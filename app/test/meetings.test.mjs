// Meetings (lib/meetings.ts): which text becomes a join link, and which events count as upcoming.
import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarErrorText, focusFit, joinLink, meetingLink, meetingMinutes, upcomingMeetings } from "../lib/meetings.ts";

test("Meet, Zoom, Teams, Webex and Whereby links are found in a URL, a location or a description", () => {
  assert.deepEqual(joinLink("https://meet.google.com/abc-defg-hij"), { url: "https://meet.google.com/abc-defg-hij", service: "Meet" });
  assert.deepEqual(joinLink("", "Room 4 / https://us02web.zoom.us/j/8123456789?pwd=AbC123"), { url: "https://us02web.zoom.us/j/8123456789?pwd=AbC123", service: "Zoom" });
  assert.equal(joinLink("https://zoom.us/j/1")?.service, "Zoom");
  assert.equal(joinLink("Agenda attached.\nJoin: https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d.")?.url, "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d");
  assert.equal(joinLink("https://teams.live.com/meet/9312345678")?.service, "Teams");
  assert.equal(joinLink("https://acme.webex.com/meet/alex")?.service, "Webex");
  assert.equal(joinLink("https://whereby.com/alex-room")?.service, "Whereby");
});

test("texts are read in order, and a link that isn't a meeting is skipped for the next one", () => {
  assert.equal(joinLink(null, undefined, "https://example.com/agenda then https://meet.google.com/aaa-bbbb-ccc", "https://zoom.us/j/2")?.service, "Meet");
  assert.equal(joinLink("https://zoom.us/j/2", "https://meet.google.com/aaa-bbbb-ccc")?.service, "Zoom");
});

test("HTML descriptions: the link ends at the quote, &amp; is read as &, trailing punctuation is dropped", () => {
  assert.equal(joinLink('<p>Join <a href="https://teams.microsoft.com/l/meetup-join/x?a=1&amp;b=2">here</a></p>')?.url, "https://teams.microsoft.com/l/meetup-join/x?a=1&b=2");
  assert.equal(joinLink("(https://meet.google.com/abc-defg-hij).")?.url, "https://meet.google.com/abc-defg-hij");
  assert.equal(joinLink("<https://zoom.us/j/55>")?.url, "https://zoom.us/j/55");
});

test("anything else never becomes a link", () => {
  for (const bad of [
    "http://meet.google.com/abc-defg-hij",                    // not https
    "https://meet.google.com.evil.example/abc",               // look-alike host
    "https://evilzoom.us/j/1", "https://zoom.us.evil.example/j/1", "https://notwhereby.com/room",
    "https://meet.google.com@evil.example/abc",               // host hidden behind a username
    "https://user:pw@zoom.us/j/1",
    "https://evil.example/?next=https://meet.google.com/abc", // a meeting link inside another site's link
    "https://zoom.us:8443/j/1",                               // odd port
    "https://meet.google.com/", "https://zoom.us",            // no meeting in it
    "javascript:alert(1)//https://", "data:text/html,<script>1</script>", "HTTPS://", "meet.google.com/abc-defg-hij",
    "https://example.com/meeting", "", "   ",
  ]) assert.equal(joinLink(bad), null, bad);
  assert.equal(meetingLink("javascript:alert(1)"), null);
  assert.equal(meetingLink("https://zoom.us/j/1?" + "a".repeat(3000)), null, "over-long link");
  assert.equal(joinLink(42, {}), null, "non-strings are ignored");
});

test("what comes back is the parsed link, so markup in the text can't ride along", () => {
  const l = joinLink('https://meet.google.com/abc"onmouseover="alert(1)');
  assert.equal(l?.url, "https://meet.google.com/abc");
  assert.equal(joinLink("https://MEET.GOOGLE.COM/abc")?.url, "https://meet.google.com/abc");
});

const ev = (o) => ({ date: "2026-10-14", start: "2026-10-14T13:00:00.000Z", end: "2026-10-14T14:00:00.000Z", startTime: "09:00", endTime: "10:00", allDay: false, title: "Sync", calendar: 0, join: null, ...o });
const NOW = new Date("2026-10-14T13:30:00.000Z");

test("upcoming: timed events that haven't ended, soonest first", () => {
  const list = upcomingMeetings([
    ev({ title: "Later", start: "2026-10-15T15:00:00.000Z", end: "2026-10-15T16:00:00.000Z", date: "2026-10-15" }),
    ev({ title: "Running" }),
    ev({ title: "Over", start: "2026-10-14T11:00:00.000Z", end: "2026-10-14T12:00:00.000Z" }),
    ev({ title: "Just ended", end: NOW.toISOString() }),
    ev({ title: "Holiday", allDay: true, startTime: null, endTime: null, end: "2026-10-15T00:00:00.000Z" }),
    ev({ title: "Soon", start: "2026-10-14T14:00:00.000Z", end: "2026-10-14T14:30:00.000Z" }),
  ], NOW);
  assert.deepEqual(list.map((e) => e.title), ["Running", "Soon", "Later"]);
});

test("upcoming: an event past midnight is listed once, on its first day; the same slot in two calendars stays twice", () => {
  const night = { title: "Night call", start: "2026-10-15T02:00:00.000Z", end: "2026-10-15T05:00:00.000Z" };
  const list = upcomingMeetings([
    ev({ ...night, date: "2026-10-15", startTime: null, endTime: "01:00" }),
    ev({ ...night, date: "2026-10-14", startTime: "22:00", endTime: null }),
    ev({ ...night, date: "2026-10-14", startTime: "22:00", endTime: null, calendar: 1 }),
  ], NOW);
  assert.deepEqual(list.map((e) => [e.date, e.calendar]), [["2026-10-14", 0], ["2026-10-14", 1]]);
  assert.deepEqual(upcomingMeetings([], NOW), []);
});

// A day from 04:00Z to 04:00Z the next day (midnight to midnight four hours west of UTC).
const D0 = Date.parse("2026-10-14T04:00:00.000Z"), D1 = Date.parse("2026-10-15T04:00:00.000Z");
const m = (start, end, o = {}) => ({ start: `2026-10-${start}:00.000Z`, end: `2026-10-${end}:00.000Z`, allDay: false, ...o });

test("meeting minutes: timed events add up; all-day, free and focus-plan events don't count", () => {
  assert.equal(meetingMinutes([], D0, D1), 0);
  assert.equal(meetingMinutes([m("14T13:00", "14T14:00"), m("14T16:00", "14T16:45")], D0, D1), 105);
  assert.equal(meetingMinutes([m("14T13:00", "14T14:00"), m("14T00:00", "15T00:00", { allDay: true }), m("14T15:00", "14T17:00", { busy: false })], D0, D1), 60);
  assert.equal(meetingMinutes([m("14T13:00", "14T14:00", { busy: true })], D0, D1), 60);
});

test("meeting minutes: overlapping meetings are counted once", () => {
  assert.equal(meetingMinutes([m("14T13:00", "14T14:00"), m("14T13:30", "14T14:30")], D0, D1), 90, "partial overlap");
  assert.equal(meetingMinutes([m("14T13:00", "14T15:00"), m("14T13:30", "14T14:00")], D0, D1), 120, "one inside the other");
  assert.equal(meetingMinutes([m("14T13:00", "14T14:00"), m("14T13:00", "14T14:00")], D0, D1), 60, "the same slot in two calendars");
  assert.equal(meetingMinutes([m("14T13:00", "14T14:00"), m("14T14:00", "14T15:00")], D0, D1), 120, "back to back");
  assert.equal(meetingMinutes([m("14T16:00", "14T17:00"), m("14T13:00", "14T13:30"), m("14T13:15", "14T16:30"), m("14T20:00", "14T20:30")], D0, D1), 270, "a chain, given out of order");
});

test("meeting minutes: clipped to the day", () => {
  assert.equal(meetingMinutes([m("14T03:00", "14T05:00")], D0, D1), 60, "started the evening before");
  assert.equal(meetingMinutes([m("15T03:00", "15T06:00")], D0, D1), 60, "runs past midnight");
  assert.equal(meetingMinutes([m("13T12:00", "16T12:00")], D0, D1), 24 * 60, "covers the whole day");
  assert.equal(meetingMinutes([m("13T12:00", "14T04:00"), m("15T04:00", "15T05:00")], D0, D1), 0, "ends as the day starts, starts as it ends");
  assert.equal(meetingMinutes([m("14T14:00", "14T13:00"), { start: "nope", end: "nope", allDay: false }], D0, D1), 0, "backwards or unreadable times");
});

test("focus fit: meetings come out of the day's focus, and the work is measured against what is left", () => {
  assert.deepEqual(focusFit(360, 0, 180), { free: 360, over: 0, fill: 50 });
  assert.deepEqual(focusFit(360, 120, 240), { free: 240, over: 0, fill: 100 }, "exactly fits: no warning");
  assert.deepEqual(focusFit(360, 120, 300), { free: 240, over: 60, fill: 100 }, "fits the day, not what meetings leave");
  assert.deepEqual(focusFit(360, 500, 60), { free: 0, over: 60, fill: 100 }, "a day of meetings leaves nothing");
  assert.deepEqual(focusFit(360, 500, 0), { free: 0, over: 0, fill: 0 }, "nothing due: nothing to warn about");
  assert.deepEqual(focusFit(360, NaN, 90), { free: 360, over: 0, fill: 25 });
  assert.deepEqual(focusFit(360, -30, 90), { free: 360, over: 0, fill: 25 });
});

test("calendarErrorText: a fixed phrase for each way the feed fails, never the raw message (audit H 9.8)", () => {
  assert.equal(calendarErrorText(Object.assign(new Error("Calendar fetch failed (404)"), { feedStatus: 404 })), "the calendar feed answered 404");
  assert.equal(calendarErrorText(Object.assign(new Error("x"), { name: "TimeoutError" })), "the calendar feed didn't answer in time");
  assert.equal(calendarErrorText(new TypeError("fetch failed")), "the calendar feed couldn't be reached");
  const raw = new Error("Unexpected token at https://calendar.example.com/private/secret-token/basic.ics line 3");
  assert.equal(calendarErrorText(raw), "the calendar feed couldn't be read");
  for (const odd of [null, undefined, "boom", { feedStatus: "404" }, { feedStatus: 99999 }]) assert.equal(calendarErrorText(odd), "the calendar feed couldn't be read");
});
