package com.saferminds.app.data.timetable

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Calendar

class TimetablePdfParserTest {
    @Test
    fun parsesCourseDayTimeAndRoom() {
        val result = TimetablePdfParser.parse(
            "Monday 09:00-10:00 Introduction to Psychology Room 204"
        )

        assertEquals(1, result.size)
        assertEquals("Introduction to Psychology", result.single().courseName)
        assertEquals(Calendar.MONDAY, result.single().dayOfWeek)
        assertEquals(9 * 60, result.single().startMinutes)
        assertEquals("Room 204", result.single().venue)
        assertEquals(9 * 60, result.single().toTimetableClass()?.startMinutes)
    }

    @Test
    fun parsesTwelveHourTimeAndMultipleWeekdays() {
        val result = TimetablePdfParser.parse(
            "Tue/Wed 2:30 PM - 4:00 PM Biology BIO-101"
        )

        assertEquals(2, result.size)
        assertTrue(result.all { it.courseName == "Biology" })
        assertTrue(result.all { it.startMinutes == 14 * 60 + 30 })
        assertTrue(result.all { it.venue == "BIO-101" })
        assertEquals(
            setOf(Calendar.TUESDAY, Calendar.WEDNESDAY),
            result.map { it.dayOfWeek }.toSet()
        )
    }

    @Test
    fun draftRejectsInvalidUserEdits() {
        val draft = TimetableClassDraft(
            courseName = "Chemistry",
            dayOfWeek = Calendar.FRIDAY,
            startMinutes = 8 * 60,
            venue = "Lab 2",
            dayInput = "Funday"
        )

        assertNull(draft.toTimetableClass())
        assertFalse(TimetablePdfParser.parse("This PDF has no class schedule").isNotEmpty())
    }
}
