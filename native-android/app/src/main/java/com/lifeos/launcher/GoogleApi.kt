package com.lifeos.launcher

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.UUID

internal data class MailPreview(val thread: String, val sender: String, val subject: String, val time: Long)

private const val GOOGLE_SCOPE = "https://www.googleapis.com/auth/"

internal fun googleScopes(area: String): List<String> =
    listOf("openid", "${GOOGLE_SCOPE}userinfo.email") + googleDataScopes(area)

internal fun googleDataScopes(area: String): List<String> = when (area) {
    "Calendar" -> listOf("${GOOGLE_SCOPE}calendar.readonly", "${GOOGLE_SCOPE}calendar.events")
    "Tasks" -> listOf("${GOOGLE_SCOPE}tasks")
    "Journal" -> listOf("${GOOGLE_SCOPE}documents", "${GOOGLE_SCOPE}drive.file")
    "Notes" -> listOf("${GOOGLE_SCOPE}drive.file")
    "Gmail" -> listOf("${GOOGLE_SCOPE}gmail.metadata")
    else -> emptyList()
}

internal class GoogleApi(private val token: String) {
    class Error(val status: Int, message: String) : Exception(message)

    fun identity(): JSONObject = json("https://www.googleapis.com/oauth2/v3/userinfo")

    fun inbox(important: Boolean, limit: Int): List<MailPreview> {
        val messages = Uri.parse("$GMAIL/messages").buildUpon()
            .appendQueryParameter("labelIds", "INBOX")
            .appendQueryParameter("maxResults", limit.toString())
            .appendQueryParameter("fields", "messages(id)")
            .apply { if (important) appendQueryParameter("labelIds", "IMPORTANT") }
            .build().toString()
        return json(messages).optJSONArray("messages").objects().mapNotNull { entry ->
            val details = Uri.parse("$GMAIL/messages/${path(entry.getString("id"))}").buildUpon()
                .appendQueryParameter("format", "metadata")
                .appendQueryParameter("metadataHeaders", "From")
                .appendQueryParameter("metadataHeaders", "Subject")
                .appendQueryParameter("fields", "threadId,internalDate,payload(headers)")
                .build().toString()
            val message = try {
                json(details)
            } catch (failure: Error) {
                if (failure.status == 404) return@mapNotNull null
                throw failure
            }
            val headers = message.optJSONObject("payload")?.optJSONArray("headers").objects()
                .associate { it.optString("name").lowercase(java.util.Locale.ROOT) to it.optString("value") }
            val from = headers["from"].orEmpty()
            val display = from.substringBefore('<').trim().trim('"').ifBlank { from.trim('<', '>') }
            MailPreview(message.getString("threadId"), display.ifBlank { "Unknown sender" },
                headers["subject"].orEmpty().ifBlank { "(No subject)" }, message.optLong("internalDate"))
        }.sortedByDescending { it.time }
    }

    fun calendars() = pages(
        "$CAL/users/me/calendarList", "items", mapOf("maxResults" to "100"), 2
    )

    fun events(calendar: String, day: LocalDate, zone: ZoneId): List<JSONObject> = pages(
        "$CAL/calendars/${path(calendar)}/events", "items", mapOf(
            "timeMin" to day.atStartOfDay(zone).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME),
            "timeMax" to day.plusDays(1).atStartOfDay(zone).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME),
            "singleEvents" to "true", "orderBy" to "startTime", "maxResults" to "50"
        ), 3
    )

    fun saveEvent(calendar: String, id: String?, data: JSONObject?) =
        mutate("$CAL/calendars/${path(calendar)}/events", id, data)

    fun taskLists() = pages("$TASK/users/@me/lists", "items", mapOf("maxResults" to "100"), 2)

    fun tasks(list: String) = pages("$TASK/lists/${path(list)}/tasks", "items",
        mapOf("showCompleted" to "true", "showHidden" to "true", "maxResults" to "100"), 3)

    fun saveTask(list: String, id: String?, data: JSONObject?, parent: String? = null) =
        mutate("$TASK/lists/${path(list)}/tasks", id, data, parent?.let { mapOf("parent" to it) }.orEmpty())

    fun journal(id: String) = json("$DOC/documents/${path(id)}")
    fun createJournal() = json("$DOC/documents", "POST", obj("title" to JOURNAL_NAME)).getString("documentId")

    fun appendJournal(id: String, heading: String, body: String) {
        val document = journal(id)
        val blocks = document.optJSONObject("body")?.optJSONArray("content").objects()
        val last = blocks.lastOrNull()
        val lastText = last?.optJSONObject("paragraph")?.let(::paragraphText).orEmpty()
        val needsNewLine = if (last?.has("paragraph") == true && lastText.isBlank()) "" else "\n"
        val headingLevel = blocks.mapNotNull {
            it.optJSONObject("paragraph")?.optJSONObject("paragraphStyle")?.optString("namedStyleType")
                ?.takeIf { style -> style.startsWith("HEADING_") }
        }.minOrNull() ?: "HEADING_1"
        val cleanBody = body.replace("\r\n", "\n").replace('\r', '\n')
        val text = "$needsNewLine$heading\n$cleanBody"
        val start = (last?.optInt("endIndex", 2) ?: 2).minus(1).coerceAtLeast(1) + needsNewLine.length
        val headingEnd = start + heading.length + 1
        fun style(from: Int, to: Int, name: String) = obj("updateParagraphStyle" to obj(
            "range" to obj("startIndex" to from, "endIndex" to to),
            "paragraphStyle" to obj("namedStyleType" to name), "fields" to "namedStyleType"
        ))
        val requests = JSONArray()
            .put(obj("insertText" to obj("endOfSegmentLocation" to JSONObject(), "text" to text)))
            .put(style(start, headingEnd, headingLevel))
            .put(style(headingEnd, headingEnd + cleanBody.length, "NORMAL_TEXT"))
        json("$DOC/documents/${path(id)}:batchUpdate", "POST", obj(
            "requests" to requests,
            "writeControl" to obj("requiredRevisionId" to document.getString("revisionId"))
        ))
    }

    fun findFiles(name: String, mime: String) = pages("$DRIVE/files", "files", mapOf(
        "q" to "trashed = false and name = '$name' and mimeType = '$mime'",
        "fields" to "nextPageToken,files(id,name,modifiedTime)", "orderBy" to "modifiedTime desc"
    ), 2)

    fun folder(id: String) = json(url("$DRIVE/files/${path(id)}",
        mapOf("fields" to "id,name,mimeType,trashed"))).also {
        require(it.optString("mimeType") == FOLDER && !it.optBoolean("trashed")) { "Choose a Drive folder." }
    }

    fun createNotesFolder() = json("$DRIVE/files", "POST",
        obj("name" to NOTES_NAME, "mimeType" to FOLDER)).getString("id")

    fun notes(folder: String) = pages("$DRIVE/files", "files", mapOf(
        "q" to "'$folder' in parents and trashed = false and mimeType = '$DOCUMENT'",
        "fields" to "nextPageToken,files(id,name,description,appProperties,modifiedTime)",
        "orderBy" to "modifiedTime desc", "pageSize" to "50"
    ), 3)

    fun readNote(id: String) = request(url("$DRIVE/files/${path(id)}/export",
        mapOf("mimeType" to "text/plain"))).trimStart('\uFEFF').removeSuffix("\n").removeSuffix("\r")

    fun saveNote(folder: String, id: String?, title: String, body: String) {
        val checklist = body.isNotBlank() && body.lineSequence().filter { it.isNotBlank() }
            .all { it.trimStart().matches(Regex("\\[[ xX]?].*")) }
        val metadata = obj("name" to title, "mimeType" to DOCUMENT,
            "appProperties" to obj("osNoteKind" to if (checklist) "list" else "text"))
        if (id == null) metadata.put("parents", JSONArray().put(folder))
        val boundary = "lifeos-${UUID.randomUUID()}"
        val multipart = "--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
            "$metadata\r\n--$boundary\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n$body\r\n--$boundary--\r\n"
        val endpoint = "$UPLOAD/files" + if (id == null) "" else "/${path(id)}"
        request(url(endpoint, mapOf("uploadType" to "multipart")), if (id == null) "POST" else "PATCH",
            multipart, "multipart/related; boundary=$boundary")
    }

    fun trashNote(id: String) = json("$DRIVE/files/${path(id)}", "PATCH", obj("trashed" to true))

    private fun mutate(endpoint: String, id: String?, body: JSONObject?, query: Map<String, String> = emptyMap()) {
        val target = url(if (id == null) endpoint else "$endpoint/${path(id)}", query)
        json(target, if (id == null) "POST" else if (body == null) "DELETE" else "PATCH", body)
    }

    private fun pages(endpoint: String, field: String, query: Map<String, String>, max: Int): List<JSONObject> {
        val items = mutableListOf<JSONObject>()
        var next = ""
        repeat(max) {
            val params = if (next.isBlank()) query else query + ("pageToken" to next)
            val response = json(url(endpoint, params))
            items += response.optJSONArray(field).objects()
            next = response.optString("nextPageToken")
            if (next.isBlank()) return items
        }
        return items
    }

    private fun json(endpoint: String, method: String = "GET", payload: JSONObject? = null): JSONObject =
        request(endpoint, method, payload?.toString(), "application/json; charset=UTF-8")
            .let { if (it.isBlank()) JSONObject() else JSONObject(it) }

    private fun request(endpoint: String, method: String = "GET", payload: String? = null,
                        contentType: String = "application/json"): String {
        val connection = URL(endpoint).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 10_000
            connection.readTimeout = 15_000
            connection.setRequestProperty("Authorization", "Bearer $token")
            if (payload != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", contentType)
                val bytes = payload.toByteArray(Charsets.UTF_8)
                connection.setFixedLengthStreamingMode(bytes.size)
                connection.outputStream.use { it.write(bytes) }
            }
            val status = connection.responseCode
            if (status !in 200..299) {
                val raw = connection.errorStream?.bufferedReader()?.use { reader ->
                    val chars = CharArray(4096)
                    val count = reader.read(chars)
                    if (count > 0) String(chars, 0, count) else ""
                }.orEmpty()
                val reason = runCatching { JSONObject(raw).optJSONObject("error")?.optString("message") }
                    .getOrNull()?.takeIf { it.isNotBlank() }
                throw Error(status, reason ?: "Google returned HTTP $status.")
            }
            return connection.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
                val result = StringBuilder()
                val chars = CharArray(4096)
                while (true) {
                    val count = reader.read(chars)
                    if (count < 0) break
                    require(result.length + count <= 2_000_000) { "This file is too large to open in LifeOS." }
                    result.append(chars, 0, count)
                }
                result.toString()
            }
        } finally {
            connection.disconnect()
        }
    }

    companion object {
        const val JOURNAL_NAME = "Personal OS — Journal"
        const val NOTES_NAME = "Personal OS — Notes"
        const val DOCUMENT = "application/vnd.google-apps.document"
        const val FOLDER = "application/vnd.google-apps.folder"
        private const val CAL = "https://www.googleapis.com/calendar/v3"
        private const val TASK = "https://tasks.googleapis.com/tasks/v1"
        private const val DOC = "https://docs.googleapis.com/v1"
        private const val DRIVE = "https://www.googleapis.com/drive/v3"
        private const val UPLOAD = "https://www.googleapis.com/upload/drive/v3"
        private const val GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me"
    }
}

internal fun obj(vararg fields: Pair<String, Any?>) = JSONObject().apply {
    fields.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) }
}

internal fun path(value: String): String = Uri.encode(value)

private fun url(endpoint: String, params: Map<String, String>): String =
    Uri.parse(endpoint).buildUpon().apply {
        params.forEach { (key, value) -> appendQueryParameter(key, value) }
    }.toString()

internal fun paragraphText(paragraph: JSONObject): String =
    paragraph.optJSONArray("elements").objects().joinToString("") {
        it.optJSONObject("textRun")?.optString("content").orEmpty()
    }

internal fun documentText(blocks: JSONArray?): String = buildString {
    for (block in blocks.objects()) {
        block.optJSONObject("paragraph")?.let { append(paragraphText(it)) }
        for (row in block.optJSONObject("table")?.optJSONArray("tableRows").objects()) {
            for (cell in row.optJSONArray("tableCells").objects()) {
                append(documentText(cell.optJSONArray("content")))
            }
        }
        block.optJSONObject("tableOfContents")?.let { append(documentText(it.optJSONArray("content"))) }
    }
}
