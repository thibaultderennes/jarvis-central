/**
 * Jarvis → your inbox.
 * Emails you each new report from your Jarvis Central (project reviews, the week recap, coaching, the Jarvis review,
 * security audits, screenings, analyses…) as it comes in, from your own Google account to your own address. The
 * site renders each email; this script only fetches it and sends it. Checks every 15 minutes.
 *
 * Setup: in your Apps Script project at https://script.google.com (the calendar one, or a new one), add a file
 * (+ → Script), name it Mail, paste this whole file, press Run on `installReports`, and allow Gmail when Google asks.
 * Only reports that arrive after that are emailed. To stop: run `stopReports`.
 *
 * The names here start with MAIL_ / Reports so they don't clash with the calendar script in the same project.
 */
const MAIL_JARVIS_URL = "__JARVIS_URL__";
const MAIL_TOKEN = "__JARVIS_MAIL_TOKEN__"; // can read the reports not emailed yet and mark them emailed, nothing else
const MAIL_TO = "__JARVIS_MAIL_TO__";       // empty = the Google account that runs this script (you)
const MAIL_SINCE_KEY = "jarvis.mail.since";       // reports created before this time are never emailed
const MAIL_UNCONFIRMED_KEY = "jarvis.mail.unconfirmed"; // sent, but the site didn't hear about it yet

function installReports() {
  stopReports();
  PropertiesService.getScriptProperties().setProperty(MAIL_SINCE_KEY, new Date().toISOString());
  ScriptApp.newTrigger("sendJarvisReports").timeBased().everyMinutes(15).create();
  console.log("Report emails are on. Reports that reach the site from now on are emailed to " + mailRecipient_() + ".");
  sendJarvisReports();
}

function stopReports() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "sendJarvisReports") ScriptApp.deleteTrigger(t);
  });
  console.log("Report emails are off. Run installReports to turn them back on.");
}

function sendJarvisReports() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // the previous run is still sending
  try {
    const props = PropertiesService.getScriptProperties();
    const since = props.getProperty(MAIL_SINCE_KEY);
    if (!since) { console.log("Run installReports first."); return; }
    // Emails sent last time whose "sent" never reached the site: report them first, and never send them twice.
    let unconfirmed = JSON.parse(props.getProperty(MAIL_UNCONFIRMED_KEY) || "[]");
    if (unconfirmed.length && confirmSent_(unconfirmed)) { unconfirmed = []; props.deleteProperty(MAIL_UNCONFIRMED_KEY); }

    const res = UrlFetchApp.fetch(MAIL_JARVIS_URL + "/api/mail/reports?since=" + encodeURIComponent(since), {
      headers: { Authorization: "Bearer " + MAIL_TOKEN }, muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) throw new Error("Jarvis answered " + res.getResponseCode() + ": " + res.getContentText().slice(0, 200));
    const reports = JSON.parse(res.getContentText()).reports || [];
    const to = mailRecipient_(), sent = [];
    for (let i = 0; i < reports.length; i++) {
      const r = reports[i];
      if (unconfirmed.indexOf(r.id) >= 0) continue;
      if (MailApp.getRemainingDailyQuota() < 1) { console.log("Gmail's daily sending limit is reached: the rest go out tomorrow."); break; }
      try {
        MailApp.sendEmail({ to: to, subject: r.subject, body: r.text, htmlBody: r.html, name: "Jarvis Central" });
        sent.push(r.id);
      } catch (e) {
        console.log("Couldn't send " + r.id + ": " + e + ". It's tried again next time.");
        break;
      }
    }
    if (sent.length && !confirmSent_(sent)) props.setProperty(MAIL_UNCONFIRMED_KEY, JSON.stringify(unconfirmed.concat(sent).slice(-200)));
    if (sent.length) console.log("Emailed " + sent.length + " report" + (sent.length === 1 ? "" : "s") + ".");
  } finally {
    lock.releaseLock();
  }
}

/** Tell the site these reports were emailed. True when it heard. */
function confirmSent_(ids) {
  const res = UrlFetchApp.fetch(MAIL_JARVIS_URL + "/api/mail/sent", {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + MAIL_TOKEN }, payload: JSON.stringify({ ids: ids }),
  });
  return res.getResponseCode() === 200;
}

function mailRecipient_() {
  return MAIL_TO && MAIL_TO.indexOf("@") > 0 ? MAIL_TO : Session.getEffectiveUser().getEmail();
}
