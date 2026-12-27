# Changelog

## 1.3.0

- New: **several messages per schedule**. The interval is split evenly between them, in your order. Every 30 minutes with 3 messages means one message every 10 minutes.
- New: **split limit**. Messages are never closer than 1 minute. A schedule that does not fit cannot be saved or started.
- New: **several schedules**, each with its own channel, messages and interval.
- New: a **notice about the risk of a ban**, which you accept once before the first start.
- New: optional **daily send limit** and **quiet hours** for each schedule.
- New: **send history** with channel, time and errors, and a button to clear it.
- Your saved messages, channel, interval and switches from 1.2.0 are kept. A schedule that was running is stopped by the update: open it and tap **Start**.

## 1.2.0

- New: **Send automatically**, on by default. Sends the message from your account when it is time.
- New: **Test send now**.

## 1.1.0

- Fixed: "Could not fill the message box". Version 1.0.0 used a text function from an older Discord. The plugin now uses the message box's own functions.
- It waits up to 10 seconds for the message box, tries up to 3 times and checks that the text is really there.
- New: **Test fill now** and **Copy test report**.

## 1.0.0

- First version.
