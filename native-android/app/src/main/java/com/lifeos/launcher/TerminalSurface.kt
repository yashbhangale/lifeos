package com.lifeos.launcher

import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Canvas
import android.graphics.Typeface
import android.text.InputType
import android.util.AttributeSet
import android.view.GestureDetector
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import com.termux.terminal.KeyHandler
import com.termux.terminal.TerminalEmulator
import com.termux.terminal.TerminalOutput
import com.termux.terminal.TextStyle
import com.termux.view.TerminalRenderer
import kotlin.math.roundToInt

/** A native terminal view connected to an SSH PTY through callbacks. */
class TerminalSurface(context: Context, attrs: AttributeSet?) : View(context, attrs) {
    private val renderer = TerminalRenderer((13 * resources.displayMetrics.scaledDensity).roundToInt(), Typeface.MONOSPACE)
    private var emulator: TerminalEmulator? = null
    private var topRow = 0
    private var scrollPixels = 0f
    private var controlArmed = false
    private var interactive = false
    internal var send: (ByteArray) -> Unit = {}
    internal var resized: (TerminalSize) -> Unit = {}
    internal var controlChanged: (Boolean) -> Unit = {}
    internal var terminalSize = TerminalSize(60, 24, 0, 0)
        private set

    private val output = object : TerminalOutput() {
        override fun write(bytes: ByteArray, offset: Int, count: Int) {
            if (interactive && count > 0) send(bytes.copyOfRange(offset, offset + count))
        }
        override fun titleChanged(oldTitle: String?, newTitle: String?) = Unit
        override fun onCopyTextToClipboard(text: String?) = Unit
        override fun onPasteTextFromClipboard() = Unit
        override fun onBell() = Unit
        override fun onColorsChanged() = invalidate()
    }

    private val gestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(event: MotionEvent): Boolean {
            scrollPixels = 0f
            return true
        }

        override fun onSingleTapUp(event: MotionEvent): Boolean {
            performClick()
            return true
        }

        override fun onLongPress(event: MotionEvent) {
            clipboardMenu()
        }

        override fun onScroll(first: MotionEvent?, current: MotionEvent, dx: Float, dy: Float): Boolean {
            val screen = emulator ?: return false
            scrollPixels += dy
            val rows = (scrollPixels / renderer.fontLineSpacing).toInt()
            scrollPixels -= rows * renderer.fontLineSpacing
            if (rows == 0) return true
            if (interactive && screen.isMouseTrackingActive && screen.isAlternateBufferActive) {
                val code = if (rows < 0) TerminalEmulator.MOUSE_WHEELUP_BUTTON else TerminalEmulator.MOUSE_WHEELDOWN_BUTTON
                val column = ((current.x - paddingLeft) / renderer.fontWidth).toInt() + 1
                val line = ((current.y - paddingTop) / renderer.fontLineSpacing).toInt() + 1
                repeat(kotlin.math.abs(rows).coerceAtMost(12)) {
                    screen.sendMouseEvent(code, column.coerceIn(1, screen.mColumns), line.coerceIn(1, screen.mRows), true)
                }
            } else {
                topRow = (topRow + rows).coerceIn(-screen.screen.activeTranscriptRows, 0)
                invalidate()
            }
            return true
        }
    })

    init {
        isFocusable = true
        isFocusableInTouchMode = true
        isClickable = true
        importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        contentDescription = "SSH terminal. Tap for keyboard. Touch and hold for copy and paste."
    }

    internal fun reset() {
        topRow = 0
        emulator = newEmulator()
        invalidate()
    }

    private fun newEmulator(): TerminalEmulator {
        val current = terminalSize
        return TerminalEmulator(output, current.columns, current.rows,
            renderer.fontWidth.roundToInt(), renderer.fontLineSpacing, 512, null).also { screen ->
            screen.mColors.mCurrentColors[TextStyle.COLOR_INDEX_FOREGROUND] = context.getColor(R.color.text)
            screen.mColors.mCurrentColors[TextStyle.COLOR_INDEX_BACKGROUND] = context.getColor(R.color.background)
            screen.mColors.mCurrentColors[TextStyle.COLOR_INDEX_CURSOR] = context.getColor(R.color.cyan)
        }
    }

    internal fun append(bytes: ByteArray) {
        val screen = emulator ?: newEmulator().also { emulator = it }
        screen.append(bytes, bytes.size)
        if (topRow < 0) topRow = (topRow - screen.scrollCounter).coerceAtLeast(-screen.screen.activeTranscriptRows)
        screen.clearScrollCounter()
        invalidate()
    }

    internal fun enableInput(enabled: Boolean) {
        interactive = enabled
        if (!enabled) {
            setControl(false)
            hideKeyboard()
        }
    }

    override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
        val textWidth = (width - paddingLeft - paddingRight).coerceAtLeast(1)
        val textHeight = (height - paddingTop - paddingBottom).coerceAtLeast(1)
        val columns = (textWidth / renderer.fontWidth).toInt().coerceAtLeast(4)
        val rows = (textHeight / renderer.fontLineSpacing).coerceAtLeast(4)
        val next = TerminalSize(columns, rows, textWidth, textHeight)
        if (next == terminalSize) return
        terminalSize = next
        emulator?.resize(columns, rows, renderer.fontWidth.roundToInt(), renderer.fontLineSpacing)
        topRow = 0
        resized(next)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val screen = emulator ?: return
        canvas.save()
        canvas.translate(paddingLeft.toFloat(), paddingTop.toFloat())
        renderer.render(screen, canvas, topRow, -1, -1, -1, -1)
        canvas.restore()
    }

    override fun onTouchEvent(event: MotionEvent): Boolean = gestures.onTouchEvent(event) || super.onTouchEvent(event)

    override fun performClick(): Boolean {
        super.performClick()
        if (interactive) showKeyboard()
        return true
    }

    internal fun showKeyboard() {
        if (!interactive || !isShown) return
        requestFocus()
        post {
            if (interactive && hasFocus() && isShown) {
                context.getSystemService(InputMethodManager::class.java)
                    .showSoftInput(this, InputMethodManager.SHOW_IMPLICIT)
            }
        }
    }

    internal fun hideKeyboard() {
        if (hasFocus()) context.getSystemService(InputMethodManager::class.java)
            .hideSoftInputFromWindow(windowToken, 0)
        clearFocus()
    }

    internal fun toggleControl() {
        if (interactive) setControl(!controlArmed)
    }

    private fun setControl(value: Boolean) {
        controlArmed = value
        controlChanged(value)
    }

    internal fun sendKey(keyCode: Int, modifiers: Int = 0): Boolean {
        val screen = emulator ?: return false
        if (!interactive) return false
        val code = KeyHandler.getCode(keyCode, if (controlArmed) modifiers or KeyHandler.KEYMOD_CTRL else modifiers,
            screen.isCursorKeysApplicationMode, screen.isKeypadApplicationMode) ?: return false
        writeText(code)
        setControl(false)
        return true
    }

    private fun writeText(text: String) {
        if (!interactive || text.isEmpty()) return
        topRow = 0
        output.write(text)
        invalidate()
    }

    private fun inputText(text: String, hardwareControl: Boolean = false, alt: Boolean = false) {
        if (!interactive || text.isEmpty()) return
        val modifiers = controlArmed || hardwareControl
        val first = text[0]
        val controlled = when (first) {
            in 'a'..'z' -> (first - 'a' + 1).toChar()
            in '@'..'_' -> (first.code and 31).toChar()
            ' ' -> '\u0000'
            '?' -> '\u007f'
            else -> first
        }
        val value = if (modifiers) controlled + text.substring(1) else text
        writeText((if (alt) "\u001b" else "") + value.replace("\r\n", "\r").replace('\n', '\r'))
        if (controlArmed) setControl(false)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (!interactive || keyCode == KeyEvent.KEYCODE_BACK) return super.onKeyDown(keyCode, event)
        var modifiers = 0
        if (event.isCtrlPressed) modifiers = modifiers or KeyHandler.KEYMOD_CTRL
        if (event.isAltPressed) modifiers = modifiers or KeyHandler.KEYMOD_ALT
        if (event.isShiftPressed) modifiers = modifiers or KeyHandler.KEYMOD_SHIFT
        if (sendKey(keyCode, modifiers)) return true
        val unicode = event.getUnicodeChar(event.metaState and
            (KeyEvent.META_CTRL_MASK or KeyEvent.META_ALT_MASK).inv())
        if (!Character.isValidCodePoint(unicode) || unicode == 0) return super.onKeyDown(keyCode, event)
        inputText(String(Character.toChars(unicode)), event.isCtrlPressed, event.isAltPressed)
        return true
    }

    override fun onCheckIsTextEditor() = interactive

    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        if (!interactive) return null
        outAttrs.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or
            InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or InputType.TYPE_TEXT_FLAG_MULTI_LINE
        outAttrs.imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
        outAttrs.initialSelStart = 0
        outAttrs.initialSelEnd = 0
        return object : BaseInputConnection(this@TerminalSurface, false) {
            private var composing = ""
            override fun setComposingText(text: CharSequence?, newCursorPosition: Int): Boolean {
                composing = text?.toString().orEmpty()
                return true
            }

            override fun finishComposingText(): Boolean {
                inputText(composing)
                composing = ""
                return true
            }

            override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean {
                composing = ""
                inputText(text?.toString().orEmpty())
                return true
            }

            override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean {
                if (composing.isNotEmpty()) {
                    composing = composing.dropLast(beforeLength.coerceIn(0, composing.length))
                    return true
                }
                repeat(beforeLength.coerceIn(0, 64)) { sendKey(KeyEvent.KEYCODE_DEL) }
                repeat(afterLength.coerceIn(0, 64)) { sendKey(KeyEvent.KEYCODE_FORWARD_DEL) }
                return true
            }

            override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int) =
                deleteSurroundingText(beforeLength, afterLength)

            override fun performEditorAction(actionCode: Int): Boolean {
                sendKey(KeyEvent.KEYCODE_ENTER)
                return true
            }
        }
    }

    private fun clipboardMenu() {
        val screen = emulator ?: return
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        val choices = if (interactive) arrayOf("Copy visible screen", "Paste") else arrayOf("Copy visible screen")
        AlertDialog.Builder(context).setItems(choices) { _, choice ->
            if (choice == 0) {
                val text = screen.getSelectedText(0, topRow, screen.mColumns - 1, topRow + screen.mRows - 1)
                clipboard.setPrimaryClip(ClipData.newPlainText("SSH terminal", text))
            } else {
                val clip = clipboard.primaryClip
                if (clip != null && clip.itemCount > 0) {
                    clip.getItemAt(0).text?.toString()?.take(32_768)?.let(screen::paste)
                }
            }
        }.show()
    }
}
