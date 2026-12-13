package com.lifeos.launcher

import android.os.Handler
import android.os.Looper
import android.util.Base64
import com.jcraft.jsch.ChannelShell
import com.jcraft.jsch.HostKey
import com.jcraft.jsch.HostKeyRepository
import com.jcraft.jsch.JSch
import com.jcraft.jsch.Session
import com.jcraft.jsch.SocketFactory
import com.jcraft.jsch.UserInfo
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.security.MessageDigest
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal data class SshTarget(
    val host: String, val port: Int, val user: String, val fingerprint: String, val tailscale: Boolean
)

internal data class TerminalSize(val columns: Int, val rows: Int, val width: Int, val height: Int)

internal class SshConnection(
    private val target: SshTarget,
    initialSize: TerminalSize,
    private val onReady: () -> Unit,
    private val onData: (ByteArray) -> Unit,
    private val onApproval: (String) -> Unit,
    private val onClose: (String) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    private val reader = Executors.newSingleThreadExecutor()
    private val writer = Executors.newSingleThreadExecutor()
    private val finished = AtomicBoolean()
    private val pending = ArrayBlockingQueue<ByteArray>(16)
    private val scheduled = AtomicBoolean()
    private var offeredFingerprint: String? = null
    private var banner: String? = null
    @Volatile private var socket: Socket? = null
    @Volatile private var shell: ChannelShell? = null
    @Volatile private var remoteInput: OutputStream? = null
    @Volatile private var size = initialSize

    fun start(secret: ByteArray, key: ByteArray?) {
        reader.execute {
            val ssh = JSch()
            var session: Session? = null
            var reason = "Connection closed."
            try {
                if (key != null) ssh.addIdentity("selected", key, null, secret.takeIf { it.isNotEmpty() })
                ssh.hostKeyRepository = pinRepository()
                val connection = ssh.getSession(target.user, target.host, target.port)
                session = connection
                configure(connection, secret, key)
                connection.connect(if (target.tailscale) 120_000 else 8_000)
                secret.fill(0)
                key?.fill(0)

                val terminal = connection.openChannel("shell") as ChannelShell
                shell = terminal
                terminal.setPty(true)
                val dimensions = size
                terminal.setPtyType("xterm-256color", dimensions.columns, dimensions.rows,
                    dimensions.width, dimensions.height)
                val input = terminal.inputStream
                remoteInput = terminal.outputStream
                terminal.connect(8_000)
                sendSize()
                main.post { if (!finished.get()) onReady() }
                val buffer = ByteArray(8_192)
                while (!finished.get()) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    val chunk = buffer.copyOf(count)
                    while (!finished.get() && !pending.offer(chunk, 200, TimeUnit.MILLISECONDS)) Unit
                    if (!finished.get()) scheduleDrain()
                }
                if (terminal.exitStatus >= 0) reason = "Session ended · exit ${terminal.exitStatus}"
            } catch (failure: Exception) {
                reason = if (offeredFingerprint != null && offeredFingerprint != target.fingerprint) {
                    "Host key mismatch. The server offered $offeredFingerprint."
                } else {
                    listOfNotNull(failure.message ?: "SSH connection failed.", banner).joinToString("\n")
                }
            } finally {
                secret.fill(0)
                key?.fill(0)
                closeTransport()
                session?.disconnect()
                runCatching { ssh.removeAllIdentity() }
                writer.shutdownNow()
                reader.shutdown()
                if (finished.compareAndSet(false, true)) {
                    main.post {
                        drainRemaining()
                        onClose(reason)
                    }
                }
            }
        }
    }

    fun write(bytes: ByteArray) {
        val destination = remoteInput ?: return
        if (finished.get() || shell?.isConnected != true) return
        submitWrite {
            destination.apply {
                write(bytes)
                flush()
            }
        }
    }

    fun resize(dimensions: TerminalSize) {
        if (size == dimensions) return
        size = dimensions
        if (shell?.isConnected == true) submitWrite(::sendSize)
    }

    fun disconnect() {
        if (!finished.compareAndSet(false, true)) return
        runCatching { socket?.close() }
        writer.shutdownNow()
        reader.shutdownNow()
        pending.clear()
    }

    private fun closeTransport() {
        shell?.disconnect()
        runCatching { socket?.close() }
    }

    private fun submitWrite(run: () -> Unit) {
        try {
            writer.execute {
                try {
                    run()
                } catch (_: Exception) {
                    runCatching { socket?.close() }
                }
            }
        } catch (_: RejectedExecutionException) {
            // The connection closed between the input event and the queued write.
        }
    }

    private fun sendSize() {
        val latest = size
        shell?.setPtySize(latest.columns, latest.rows, latest.width, latest.height)
    }

    private fun scheduleDrain() {
        if (!scheduled.compareAndSet(false, true)) return
        main.post {
            repeat(4) { pending.poll()?.let(onData) }
            scheduled.set(false)
            if (pending.isNotEmpty()) scheduleDrain()
        }
    }

    private fun drainRemaining() {
        while (true) onData(pending.poll() ?: return)
    }

    private fun configure(session: Session, secret: ByteArray, key: ByteArray?) {
        session.setConfig("StrictHostKeyChecking", "yes")
        session.setConfig("server_host_key", "ecdsa-sha2-nistp256,ssh-ed25519,rsa-sha2-512,rsa-sha2-256")
        session.setConfig("PreferredAuthentications", when {
            target.tailscale -> "none"
            key != null -> "publickey"
            else -> "password,keyboard-interactive"
        })
        session.setServerAliveInterval(30_000)
        session.setServerAliveCountMax(3)
        session.setSocketFactory(object : SocketFactory {
            override fun createSocket(host: String, port: Int): Socket = Socket().also { network ->
                socket = network
                check(!finished.get())
                network.connect(InetSocketAddress(host, port), 8_000)
            }
            override fun getInputStream(socket: Socket) = socket.getInputStream()
            override fun getOutputStream(socket: Socket) = socket.getOutputStream()
        })
        if (target.tailscale) session.userInfo = tailscaleAuth()
        else if (key == null && secret.isNotEmpty()) session.setPassword(secret)
    }

    private fun pinRepository() = object : HostKeyRepository {
        override fun check(host: String, key: ByteArray): Int {
            val digest = MessageDigest.getInstance("SHA-256").digest(key)
            val actual = "SHA256:" + Base64.encodeToString(digest, Base64.NO_WRAP or Base64.NO_PADDING)
            offeredFingerprint = actual
            return if (actual == target.fingerprint) HostKeyRepository.OK else HostKeyRepository.CHANGED
        }
        override fun add(hostkey: HostKey?, userinfo: UserInfo?) = Unit
        override fun remove(host: String?, type: String?) = Unit
        override fun remove(host: String?, type: String?, key: ByteArray?) = Unit
        override fun getKnownHostsRepositoryID() = "Pinned host"
        override fun getHostKey(): Array<HostKey> = emptyArray()
        override fun getHostKey(host: String?, type: String?): Array<HostKey> = emptyArray()
    }

    private fun tailscaleAuth() = object : UserInfo {
        override fun getPassphrase(): String? = null
        override fun getPassword(): String? = null
        override fun promptPassword(message: String?) = false
        override fun promptPassphrase(message: String?) = false
        override fun promptYesNo(message: String?) = false
        override fun showMessage(message: String?) {
            val text = message.orEmpty().take(1_200).trim()
            if (text.isBlank()) return
            val link = TAILSCALE_AUTH_LINK.find(text)?.value
            if (link == null) banner = text else {
                banner = "Tailscale approval is required."
                main.post { if (!finished.get()) onApproval(link) }
            }
        }
    }

    private companion object {
        val TAILSCALE_AUTH_LINK = Regex("""https://login\.tailscale\.com/a/[A-Za-z0-9_./?=&%-]+""")
    }
}
