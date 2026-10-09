package com.saferminds.app.data.timetable

import android.content.Context
import android.net.Uri
import com.saferminds.app.data.local.TimetableClassEntity
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.text.PDFTextStripper
import java.util.Calendar
import java.util.Locale

data class TimetableClassDraft(
    val courseName: String,
    val dayOfWeek: Int,
    val startMinutes: Int,
    val venue: String,
    val selected: Boolean = true,
    val dayInput: String = "",
    val timeInput: String = ""
) {
    val dayLabel: String
        get() = dayInput.ifBlank { TimetablePdfParser.DAYS.first { it.second == dayOfWeek }.first }

    val timeLabel: String
        get() = timeInput.ifBlank {
            "%02d:%02d".format(Locale.getDefault(), startMinutes / 60, startMinutes % 60)
        }

    fun toTimetableClass(): TimetableClassEntity? {
        val selectedDay = TimetablePdfParser.DAYS.firstOrNull {
            it.first.equals(dayLabel.trim(), ignoreCase = true)
        }
            ?: return null
        val timeMatch = Regex("""^(\d{1,2}):(\d{2})$""").matchEntire(timeLabel.trim()) ?: return null
        val hour = timeMatch.groupValues[1].toIntOrNull() ?: return null
        val minute = timeMatch.groupValues[2].toIntOrNull() ?: return null
        if (hour !in 0..23 || minute !in 0..59) return null
        if (courseName.isBlank() || venue.isBlank()) return null
        return TimetableClassEntity(
            courseName = courseName.trim(),
            dayOfWeek = selectedDay.second,
            startMinutes = hour * 60 + minute,
            venue = venue.trim()
        )
    }
}

object TimetablePdfParser {
    private val days = listOf(
        "Monday" to listOf("monday", "mon"),
        "Tuesday" to listOf("tuesday", "tue", "tues"),
        "Wednesday" to listOf("wednesday", "wed"),
        "Thursday" to listOf("thursday", "thu", "thur", "thurs"),
        "Friday" to listOf("friday", "fri"),
        "Saturday" to listOf("saturday", "sat"),
        "Sunday" to listOf("sunday", "sun")
    )
    private val dayRegex = Regex(
        "\\b(${days.flatMap { it.second }.joinToString("|")})\\b",
        RegexOption.IGNORE_CASE
    )
    private val timeRangeRegex = Regex(
        """(?<!\d)(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:-|–|—|\bto\b)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\b""",
        RegexOption.IGNORE_CASE
    )
    private val venueRegexes = listOf(
        Regex("""\b(?:room|rm\.?|lab|laboratory|hall|venue|building|bldg\.?|lecture theatre|theatre)\s*[-:#]?\s*[A-Za-z0-9]+(?:-[A-Za-z0-9]+)?\b""", RegexOption.IGNORE_CASE),
        Regex("""\b[A-Z]{1,5}\s*[- ]?\s*\d{2,4}[A-Z]?\b""")
    )

    fun extractText(context: Context, uri: Uri): String {
        PDFBoxResourceLoader.init(context.applicationContext)
        val input = requireNotNull(context.contentResolver.openInputStream(uri)) {
            "The selected PDF could not be opened."
        }
        input.use { stream ->
            PDDocument.load(stream).use { document ->
                require(!document.isEncrypted) { "This PDF is encrypted. Choose an unlocked timetable PDF." }
                return PDFTextStripper().getText(document)
            }
        }
    }

    fun parse(text: String): List<TimetableClassDraft> {
        val drafts = linkedSetOf<TimetableClassDraft>()
        text.lineSequence().forEach { rawLine ->
            val line = rawLine.replace(Regex("\\s+"), " ").trim()
            if (line.isBlank()) return@forEach
            val time = timeRangeRegex.find(line) ?: return@forEach
            val dayMatches = dayRegex.findAll(line).toList()
            if (dayMatches.isEmpty()) return@forEach

            val startTime = toMinutes(
                hourText = time.groupValues[1],
                minuteText = time.groupValues[2],
                meridiem = time.groupValues[3]
            ) ?: return@forEach
            val endTime = toMinutes(
                hourText = time.groupValues[4],
                minuteText = time.groupValues[5],
                meridiem = time.groupValues[6].ifBlank { time.groupValues[3] }
            ) ?: return@forEach
            if (endTime == startTime) return@forEach

            var remainder = line
            val rangesToRemove = dayMatches.map { it.range }.toMutableList()
            rangesToRemove.add(time.range)
            rangesToRemove.sortedByDescending { range -> range.first }.forEach { range ->
                remainder = remainder.removeRange(range)
            }
            remainder = remainder
                .replace(Regex("[|,;/•]+"), " ")
                .replace(Regex("\\s+"), " ")
                .trim(' ', '-', ':', '|', '/')

            var venue = ""
            val venueMatch = venueRegexes.firstNotNullOfOrNull { it.find(remainder) }
            if (venueMatch != null) {
                venue = venueMatch.value.trim()
                remainder = remainder.removeRange(venueMatch.range)
                    .replace(Regex("\\s+"), " ")
                    .trim(' ', '-', ':', '|', '/')
            }
            val courseName = remainder.trim()
            if (courseName.length < 2) return@forEach

            dayMatches.forEach dayLoop@{ dayMatch ->
                val day = days.firstOrNull { (_, aliases) ->
                    aliases.any { it.equals(dayMatch.value, ignoreCase = true) }
                } ?: return@dayLoop
                val calendarDay = when (day.first) {
                    "Monday" -> Calendar.MONDAY
                    "Tuesday" -> Calendar.TUESDAY
                    "Wednesday" -> Calendar.WEDNESDAY
                    "Thursday" -> Calendar.THURSDAY
                    "Friday" -> Calendar.FRIDAY
                    "Saturday" -> Calendar.SATURDAY
                    else -> Calendar.SUNDAY
                }
                drafts += TimetableClassDraft(courseName, calendarDay, startTime, venue)
            }
        }
        return drafts.toList().sortedWith(compareBy({ it.dayOfWeek }, { it.startMinutes }, { it.courseName }))
    }

    private fun toMinutes(hourText: String, minuteText: String, meridiem: String): Int? {
        var hour = hourText.toIntOrNull() ?: return null
        val minute = minuteText.ifBlank { "00" }.toIntOrNull() ?: return null
        if (minute !in 0..59) return null
        when (meridiem.lowercase(Locale.ROOT)) {
            "am" -> {
                if (hour !in 1..12) return null
                if (hour == 12) hour = 0
            }
            "pm" -> {
                if (hour !in 1..12) return null
                if (hour != 12) hour += 12
            }
            else -> if (hour !in 0..23) return null
        }
        return hour * 60 + minute
    }

    val DAYS: List<Pair<String, Int>> = listOf(
        "Monday" to Calendar.MONDAY,
        "Tuesday" to Calendar.TUESDAY,
        "Wednesday" to Calendar.WEDNESDAY,
        "Thursday" to Calendar.THURSDAY,
        "Friday" to Calendar.FRIDAY,
        "Saturday" to Calendar.SATURDAY,
        "Sunday" to Calendar.SUNDAY
    )
}
