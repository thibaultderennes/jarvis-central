/**
 * Jarvis → your inbox.
 * Emails you each new report from your Jarvis Central (project reviews, the week recap, coaching, the Jarvis review,
 * security audits, screenings, analyses…) as it comes in, from your own Google account to your own address. The
 * site renders each email; this script only fetches it and sends it. Checks every 15 minutes.
 *
 * Setup (`cd app && node scripts/setup.mjs mail` opens a new Apps Script project and copies this file, filled in):
 *   1. In that NEW project (not the calendar one), select everything in Code.gs, paste, and save.
 *   2. Choose installReports in the function menu, press Run, and allow Gmail when Google asks.
 *   3. A "[Test]" copy of your newest report arrives in your inbox. From then on, each new report is emailed.
 * testReports sends the test again any time; stopReports turns the emails off.
 *
 * Keep it in its own project: then no other script's triggers can touch this one's.
 */
const MAIL_JARVIS_URL = "__JARVIS_URL__";
const MAIL_TOKEN = "__JARVIS_MAIL_TOKEN__"; // can read your reports and mark them emailed, nothing else
const MAIL_TO = "__JARVIS_MAIL_TO__";       // empty = the Google account that runs this script (you)
const MAIL_SINCE_KEY = "jarvis.mail.since";       // reports created before this time are never emailed
const MAIL_UNCONFIRMED_KEY = "jarvis.mail.unconfirmed"; // sent, but the site didn't hear about it yet
const MAIL_FIX_SCOPES = "Google hasn't given this script every permission it needs. Run installReports again and, on Google's screen, tick Select all (or every box, including \"Connect to an external service\"). If no screen appears, remove the script's access at myaccount.google.com/connections, then run it again.";
const MAIL_FIX_TOKEN = "On your Mac, run `cd app && node scripts/setup.mjs mail` in the Jarvis folder, paste the new script here over this one, save, and run installReports again.";

/** Sends one test email, then checks every 15 minutes and emails each report that reaches the site from now on. */
function installReports() {
  sendTestReport_(); // throws, with what to do, if the site or Gmail fails: nothing is installed then
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "sendJarvisReports") ScriptApp.deleteTrigger(t);
  });
  PropertiesService.getScriptProperties().setProperty(MAIL_SINCE_KEY, new Date().toISOString());
  ScriptApp.newTrigger("sendJarvisReports").timeBased().everyMinutes(15).create();
  console.log("Report emails are on. A test email went to " + mailRecipient_() + "; reports that reach the site from now on follow it there.");
}

/** Sends the test email again (a "[Test]" copy of the newest report). Changes nothing else. */
function testReports() {
  sendTestReport_();
  console.log("Test email sent to " + mailRecipient_() + ".");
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

    const reports = fetchJson_("/api/mail/reports?since=" + encodeURIComponent(since)).reports || [];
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

/** The test email: the newest report, subject marked "[Test]", not marked as emailed on the site. */
function sendTestReport_() {
  // Google lets you allow some permissions and refuse others; this asks again for any that are missing.
  if (typeof ScriptApp.requireAllScopes === "function") ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  if (MAIL_TOKEN.indexOf("__") === 0 || MAIL_JARVIS_URL.indexOf("__") === 0)
    throw new Error("This is the blank template. " + MAIL_FIX_TOKEN);
  const r = fetchJson_("/api/mail/test").report;
  if (!r) throw new Error("Jarvis sent no test email. Check that your site is up to date (deploy it), then run installReports again.");
  if (MailApp.getRemainingDailyQuota() < 1) throw new Error("Gmail's daily sending limit is used up for today. Run installReports again tomorrow.");
  try {
    MailApp.sendEmail({ to: mailRecipient_(), subject: r.subject, body: r.text, htmlBody: r.html, name: "Jarvis Central" });
  } catch (e) {
    throw new Error("Gmail didn't send the test email (" + e.message + "). Run installReports again and, when Google asks, allow this script to send email as you (Review permissions → your account → Allow).");
  }
}

/** GET a Jarvis mail endpoint; errors say plainly what to do. */
function fetchJson_(path) {
  let res;
  try {
    res = UrlFetchApp.fetch(MAIL_JARVIS_URL + path, { headers: { Authorization: "Bearer " + MAIL_TOKEN }, muteHttpExceptions: true, followRedirects: false });
  } catch (e) {
    if (/permission/i.test(e.message)) throw new Error(MAIL_FIX_SCOPES);
    throw new Error("Couldn't reach Jarvis at " + MAIL_JARVIS_URL + " (" + e.message + "). Check the site opens in your browser, then run it again.");
  }
  const code = res.getResponseCode();
  if (code === 401) throw new Error("Jarvis refused this script's token (it was replaced, or never registered). " + MAIL_FIX_TOKEN);
  if (code === 404 || (code >= 300 && code < 400)) throw new Error("Jarvis at " + MAIL_JARVIS_URL + " doesn't have report emails yet. Deploy the latest version of your site, then run it again.");
  if (code !== 200) throw new Error("Jarvis answered " + code + ": " + res.getContentText().slice(0, 200) + ". Try again in a few minutes; if it keeps failing, check the site's logs.");
  return JSON.parse(res.getContentText());
}

/** Tell the site these reports were emailed. True when it heard. */
function confirmSent_(ids) {
  try {
    const res = UrlFetchApp.fetch(MAIL_JARVIS_URL + "/api/mail/sent", {
      method: "post", contentType: "application/json", muteHttpExceptions: true,
      headers: { Authorization: "Bearer " + MAIL_TOKEN }, payload: JSON.stringify({ ids: ids }),
    });
    return res.getResponseCode() === 200;
  } catch (e) {
    return false;
  }
}

function mailRecipient_() {
  return MAIL_TO && MAIL_TO.indexOf("@") > 0 ? MAIL_TO : Session.getEffectiveUser().getEmail();
}
