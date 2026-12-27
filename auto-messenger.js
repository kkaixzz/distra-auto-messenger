/*
 * Auto Messenger for Distra (Discord on iOS)
 *
 * Sends your saved messages to the channels you picked, on a schedule, from your
 * own account. A schedule has one channel, one interval and an ordered list of
 * messages. The interval is split evenly between the messages. With "Send
 * automatically" off it only opens the channel and puts the message in the
 * message box, and you press Send yourself.
 *
 * Single file plugin. Distra loads a ".js" URL with its registerPlugin loader
 * (src/plugins/flavors/enmity.ts in Distra-client/Distra-iOS).
 * Written without a build step and in plain older JavaScript on purpose, because
 * Distra evaluates this file directly on the phone.
 */
(function () {
    "use strict";

    // Distra reads these three fields from the text of this file. Keep them first.
    var META = {
        name: "Auto Messenger",
        version: "1.3.0",
        description: "Sends saved messages to your channels on a schedule, or fills them in for you to send."
    };

    var MINUTE = 60 * 1000;
    var PRESETS = [5, 10, 15, 30, 60];
    var MIN_CUSTOM = 1;
    var MAX_CUSTOM = 7 * 24 * 60;
    var MIN_GAP = MIN_CUSTOM; // Minutes between two messages of one schedule, at least.
    var MAX_LENGTH = 4000;
    var FREE_LENGTH = 2000;
    var LATE_AFTER = 30 * 1000;
    var SEND_LIMIT = 30 * 1000;
    var RETRY_AFTER = 15 * 1000;
    var FILL_BUSY = 25 * 1000;
    var MAX_ROWS = 100;
    var MAX_HISTORY = 100;
    var MAX_DAILY = 1440;
    var FILL_TRIES = 3;
    var CHANNEL_MESSAGE = 0; // DraftType.ChannelMessage in Discord's DraftStore

    var STORE_FILE = META.name;
    var STORE_KEY = "state13";
    var OLD_STORE_KEY = "state"; // Versions 1.0.0 to 1.2.0. Read once, never changed.

    var RISK_NOTICE = "Automated sending from a personal account breaks Discord's rules and can get your account banned. You use this at your own risk. The developer is not responsible for bans or other losses.";

    var STATUS_NAMES = {
        sending: "Sending",
        sent: "Sent",
        unconfirmed: "Handed to Discord",
        noanswer: "No answer",
        failed: "Failed",
        stopped: "Stopped",
        unknown: "Unknown"
    };

    // ------------------------------------------------------------------
    // Access to Distra. Everything is looked up when it is needed, never while
    // the file loads, because Discord is not ready yet at that point.

    function api() {
        if (!globalThis.distra || !globalThis.distra.metro) throw new Error("Distra was not found");
        return globalThis.distra;
    }
    function common() { return api().metro.common; }
    function RN() { return common().ReactNative; }

    function byProps() {
        try {
            return api().metro.findByProps.apply(null, arguments);
        } catch (e) {
            return undefined;
        }
    }
    function store(storeName) {
        try {
            return api().metro.findByStoreName(storeName);
        } catch (e) {
            return undefined;
        }
    }
    function log(message, error) {
        try {
            api().logger.warn("[Auto Messenger] " + message, error || "");
        } catch (e) { /* logging must never break the plugin */ }
    }
    function icon(assetName) {
        try {
            return globalThis.enmity.assets.getIDByName(assetName);
        } catch (e) {
            return undefined;
        }
    }
    function toast(text, assetName) {
        try {
            globalThis.vendetta.ui.toasts.showToast(text, assetName ? icon(assetName) : undefined);
        } catch (e) {
            log("Toast failed: " + text, e);
        }
    }
    function alertBox(title, message, buttons) {
        RN().Alert.alert(title, message, buttons || [{ text: "OK" }]);
    }
    function copy(text) {
        try {
            common().clipboard.setString(text);
            toast("Copied", "CopyIcon");
        } catch (e) {
            toast("Could not copy", "WarningIcon");
        }
    }

    // ------------------------------------------------------------------
    // Saved state
    //
    // messages: everything you saved, [{ id, text }].
    // schedules: each has a channel, an interval and messageIds in sending order.

    function defaults() {
        return {
            enabled: true,
            autoSend: true,
            autoOpen: true,
            acceptedAt: null,
            updateNotice: false,
            messages: [],
            schedules: [],
            history: []
        };
    }

    function newId() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    }

    function newSchedule() {
        return {
            id: newId(),
            guildId: null,
            guildName: null,
            channelId: null,
            channelName: null,
            messageIds: [],
            minutes: 30,
            running: false,
            nextAt: null,
            nextIndex: 0,
            lastAt: null,
            lastError: null,
            dailyCap: 0,
            quietOn: false,
            quietFrom: 22 * 60,
            quietTo: 8 * 60,
            day: "",
            sentToday: 0
        };
    }

    var state = defaults();
    var loaded = false;
    var storageError = null;
    var listeners = [];

    function isId(value) { return typeof value === "string" && /^\d{15,25}$/.test(value); }
    function isTime(value) { return typeof value === "number" && isFinite(value) && value > 0; }
    function textOrNull(value) { return typeof value === "string" && value ? value : null; }
    function countOrZero(value) { return typeof value === "number" && isFinite(value) && value >= 0 && Math.floor(value) === value ? value : 0; }
    function timeOfDay(value, fallback) {
        return typeof value === "number" && value >= 0 && value < 1440 && Math.floor(value) === value ? value : fallback;
    }

    function cleanMessages(list) {
        if (!Array.isArray(list)) return [];
        return list.filter(function (m) {
            return m && typeof m.id === "string" && typeof m.text === "string" && m.text.trim();
        }).map(function (m) { return { id: m.id, text: m.text }; });
    }

    function copyChannel(target, raw) {
        if (!isId(raw.guildId)) return;
        target.guildId = raw.guildId;
        target.guildName = textOrNull(raw.guildName);
        if (isId(raw.channelId)) {
            target.channelId = raw.channelId;
            target.channelName = textOrNull(raw.channelName);
        }
    }

    function cleanSchedule(raw, known) {
        if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !raw.id) return null;
        var s = newSchedule();
        s.id = raw.id;
        copyChannel(s, raw);
        if (Array.isArray(raw.messageIds)) {
            s.messageIds = raw.messageIds.filter(function (id, i, all) { return known[id] === true && all.indexOf(id) === i; });
        }
        if (parseMinutes(raw.minutes).ok) s.minutes = Number(raw.minutes);
        if (s.messageIds.length) s.nextIndex = countOrZero(raw.nextIndex) % s.messageIds.length;
        if (isTime(raw.nextAt)) s.nextAt = raw.nextAt;
        if (isTime(raw.lastAt)) s.lastAt = raw.lastAt;
        s.lastError = textOrNull(raw.lastError);
        s.dailyCap = Math.min(countOrZero(raw.dailyCap), MAX_DAILY);
        s.quietOn = raw.quietOn === true;
        s.quietFrom = timeOfDay(raw.quietFrom, s.quietFrom);
        s.quietTo = timeOfDay(raw.quietTo, s.quietTo);
        s.day = textOrNull(raw.day) || "";
        s.sentToday = countOrZero(raw.sentToday);
        s.running = raw.running === true;
        return s;
    }

    function cleanHistory(list) {
        if (!Array.isArray(list)) return [];
        return list.filter(function (e) {
            return e && typeof e.id === "string" && isTime(e.at) && STATUS_NAMES.hasOwnProperty(e.status);
        }).slice(0, MAX_HISTORY).map(function (e) {
            return {
                id: e.id,
                at: e.at,
                channel: textOrNull(e.channel) || "no channel",
                server: textOrNull(e.server),
                text: textOrNull(e.text) || "",
                test: e.test === true,
                // Discord was closed before the answer came.
                status: e.status === "sending" ? "unknown" : e.status,
                error: textOrNull(e.error)
            };
        });
    }

    /** Turns whatever was saved into a valid state, dropping only the broken parts. */
    function clean(raw) {
        var s = defaults();
        if (!raw || typeof raw !== "object") return s;
        if (typeof raw.enabled === "boolean") s.enabled = raw.enabled;
        if (typeof raw.autoSend === "boolean") s.autoSend = raw.autoSend;
        if (typeof raw.autoOpen === "boolean") s.autoOpen = raw.autoOpen;
        if (isTime(raw.acceptedAt)) s.acceptedAt = raw.acceptedAt;
        s.updateNotice = raw.updateNotice === true;
        s.messages = cleanMessages(raw.messages);
        var known = {};
        s.messages.forEach(function (m) { known[m.id] = true; });
        if (Array.isArray(raw.schedules)) {
            s.schedules = raw.schedules.map(function (entry) { return cleanSchedule(entry, known); }).filter(Boolean);
        }
        s.schedules.forEach(function (schedule) {
            var fits = !splitProblem(schedule.minutes, schedule.messageIds.length);
            schedule.running = schedule.running && s.enabled && s.acceptedAt !== null && schedule.messageIds.length > 0 && fits;
        });
        s.history = cleanHistory(raw.history);
        return s;
    }

    /**
     * Data saved by 1.2.0 or older: every saved message is kept, and the channel,
     * interval and message in use become the first schedule. It does not start by
     * itself, because the notice has to be accepted first.
     */
    function migrate(old) {
        var s = defaults();
        if (!old || typeof old !== "object") return s;
        if (typeof old.enabled === "boolean") s.enabled = old.enabled;
        if (typeof old.autoSend === "boolean") s.autoSend = old.autoSend;
        if (typeof old.autoOpen === "boolean") s.autoOpen = old.autoOpen;
        s.messages = cleanMessages(old.messages);
        var minutes = parseMinutes(old.minutes).ok ? Number(old.minutes) : 30;
        if (!s.messages.length && !isId(old.guildId) && minutes === 30) return s;
        var schedule = newSchedule();
        copyChannel(schedule, old);
        schedule.minutes = minutes;
        if (s.messages.some(function (m) { return m.id === old.selectedId; })) schedule.messageIds = [old.selectedId];
        if (isTime(old.lastAt)) schedule.lastAt = old.lastAt;
        schedule.lastError = textOrNull(old.lastError);
        if (old.running === true && s.enabled) {
            schedule.lastError = "Stopped by the update to 1.3.0. Tap Start to continue.";
            s.updateNotice = true;
        }
        s.schedules = [schedule];
        return s;
    }

    function load() {
        try {
            var saved = globalThis.enmity.settings.get(STORE_FILE, STORE_KEY, null);
            var old = null;
            if (saved && Array.isArray(saved.schedules)) {
                state = clean(saved);
            } else {
                old = globalThis.enmity.settings.get(STORE_FILE, OLD_STORE_KEY, null);
                state = migrate(old);
            }
            storageError = null;
            loaded = true;
            if (old) save();
        } catch (e) {
            state = defaults();
            storageError = "Saved settings could not be read.";
            log(storageError, e);
        }
    }

    function save() {
        try {
            var copyOfState = JSON.parse(JSON.stringify(state));
            globalThis.enmity.settings.set(STORE_FILE, STORE_KEY, copyOfState);
            storageError = null;
        } catch (e) {
            storageError = "Settings could not be saved. Changes may be lost when Discord closes.";
            log(storageError, e);
        }
    }

    function commit() {
        save();
        listeners.slice().forEach(function (listener) { listener(); });
    }

    function update(changes) {
        Object.keys(changes).forEach(function (key) { state[key] = changes[key]; });
        commit();
    }

    function change(schedule, changes) {
        Object.keys(changes).forEach(function (key) { schedule[key] = changes[key]; });
        commit();
    }

    function findSchedule(id) {
        return state.schedules.filter(function (s) { return s.id === id; })[0] || null;
    }

    function findMessage(id) {
        return state.messages.filter(function (m) { return m.id === id; })[0] || null;
    }

    function messageText(schedule, index) {
        var message = findMessage(schedule.messageIds[index]);
        return message ? message.text : null;
    }

    // ------------------------------------------------------------------
    // Small helpers

    function parseMinutes(value) {
        var text = String(value == null ? "" : value).trim();
        if (!/^\d+$/.test(text)) return { ok: false, error: "Enter whole minutes, for example 45." };
        var n = Number(text);
        if (n < MIN_CUSTOM) return { ok: false, error: "The shortest interval is " + MIN_CUSTOM + " minute." };
        if (n > MAX_CUSTOM) return { ok: false, error: "The longest interval is " + MAX_CUSTOM + " minutes (7 days)." };
        return { ok: true, minutes: n };
    }

    function intervalLabel(minutes) {
        if (minutes % 1440 === 0) return minutes / 1440 + (minutes === 1440 ? " day" : " days");
        if (minutes % 60 === 0) return minutes / 60 + (minutes === 60 ? " hour" : " hours");
        return minutes + (minutes === 1 ? " minute" : " minutes");
    }

    /** Like intervalLabel, for a gap that may not be a whole number of minutes. */
    function durationLabel(seconds) {
        var rest = seconds % 60;
        if (!rest) return intervalLabel(seconds / 60);
        return intervalLabel((seconds - rest) / 60) + " " + rest + (rest === 1 ? " second" : " seconds");
    }

    /** Why this many messages do not fit in the interval, or null when they do. */
    function splitProblem(minutes, count) {
        var most = Math.floor(minutes / MIN_GAP);
        if (count <= most) return null;
        return intervalLabel(minutes) + " can fit at most " + most + (most === 1 ? " message" : " messages") + " at a " + MIN_GAP + "-minute gap. Remove some messages or make the interval longer.";
    }

    function splitSummary(schedule) {
        var count = schedule.messageIds.length;
        if (!count) return "No messages yet";
        return count + (count === 1 ? " message" : " messages") + ", one every " + durationLabel(Math.round(schedule.minutes * 60 / count));
    }

    /** Time between two messages of a schedule, in ms. */
    function gapMs(schedule) {
        return Math.round(schedule.minutes * MINUTE / Math.max(1, schedule.messageIds.length));
    }

    function pad(n) { return n < 10 ? "0" + n : String(n); }

    function countdown(ms) {
        var total = Math.max(0, Math.ceil(ms / 1000));
        var h = Math.floor(total / 3600);
        var m = Math.floor((total % 3600) / 60);
        var s = total % 60;
        return h ? h + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
    }

    /** Minutes after midnight as "10:00 PM". */
    function timeLabel(value) {
        var h = Math.floor(value / 60);
        return (h % 12 || 12) + ":" + pad(value % 60) + (h < 12 ? " AM" : " PM");
    }

    /** "22:00", "10pm" or "10:30 PM" as minutes after midnight, or null. */
    function parseTime(value) {
        var match = /^(\d{1,2})(?::(\d{2}))?\s*(?:([ap])\.?(?:m\.?)?)?$/i.exec(String(value == null ? "" : value).trim());
        if (!match) return null;
        var h = Number(match[1]);
        var m = match[2] ? Number(match[2]) : 0;
        if (m > 59) return null;
        if (match[3]) {
            if (h < 1 || h > 12) return null;
            h = (h % 12) + (match[3].toLowerCase() === "p" ? 12 : 0);
        } else if (h > 23) {
            return null;
        }
        return h * 60 + m;
    }

    function clock(time) {
        var d = new Date(time);
        var label = timeLabel(d.getHours() * 60 + d.getMinutes());
        var today = new Date().toDateString() === d.toDateString();
        return today ? label : (d.getMonth() + 1) + "/" + d.getDate() + ", " + label;
    }

    function preview(text, length) {
        var line = text.replace(/\s+/g, " ").trim();
        return line.length > length ? line.slice(0, length - 1) + "\u2026" : line;
    }

    function placeName(schedule) {
        return schedule.channelName ? "#" + schedule.channelName : "New schedule";
    }

    // ------------------------------------------------------------------
    // Safety limits: quiet hours and the daily cap, in the phone's local time

    function dayOf(time) {
        var d = new Date(time);
        return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
    }

    function sentOn(schedule, time) {
        return schedule.day === dayOf(time) ? schedule.sentToday : 0;
    }

    function capReached(schedule, time) {
        return schedule.dailyCap > 0 && sentOn(schedule, time) >= schedule.dailyCap;
    }

    function inQuiet(schedule, time) {
        if (!schedule.quietOn || schedule.quietFrom === schedule.quietTo) return false;
        var d = new Date(time);
        var now = d.getHours() * 60 + d.getMinutes();
        if (schedule.quietFrom < schedule.quietTo) return now >= schedule.quietFrom && now < schedule.quietTo;
        return now >= schedule.quietFrom || now < schedule.quietTo;
    }

    /** The first moment at or after `time` when this schedule may send. */
    function allowedAt(schedule, time) {
        var t = time;
        for (var i = 0; i < 4; i += 1) {
            var d = new Date(t);
            if (capReached(schedule, t)) {
                d.setHours(24, 0, 0, 0);
            } else if (inQuiet(schedule, t)) {
                d.setHours(Math.floor(schedule.quietTo / 60), schedule.quietTo % 60, 0, 0);
                if (d.getTime() <= t) d.setDate(d.getDate() + 1);
            } else {
                return t;
            }
            t = d.getTime();
        }
        return t;
    }

    function pauseReason(schedule, time) {
        if (capReached(schedule, time)) return "Daily limit reached";
        if (inQuiet(schedule, time)) return "Quiet hours until " + timeLabel(schedule.quietTo);
        return null;
    }

    // ------------------------------------------------------------------
    // Test report: the steps of the last fill or send, kept in memory only. It
    // never holds message text, server or channel names, ids or account data.

    var report = { started: 0, lines: [] };

    function startReport() {
        report = { started: Date.now(), lines: [] };
        return report;
    }

    function note(step, result, into) {
        var target = into || report;
        if (target.lines.length < 40) target.lines.push("+" + ((Date.now() - target.started) / 1000).toFixed(1) + "s " + step + ": " + result);
    }

    /** An error in a few words, with ids and the saved message taken out. */
    function reason(error, text) {
        var words = String((error && error.message) || error);
        if (text) words = words.split(text).join("(message)");
        return words.replace(/\d{6,}/g, "(id)").slice(0, 120);
    }

    function reportText() {
        var lines = [META.name + " " + META.version + " test report"];
        try {
            var discord = api().loader.discord;
            lines.push("Distra " + api().version + ", Discord " + discord.version + " (" + discord.build + ")");
        } catch (e) {
            lines.push("Distra and Discord version: unknown");
        }
        try {
            lines.push("System: " + RN().Platform.OS + " " + RN().Platform.Version);
        } catch (e) { /* not important */ }
        return lines.concat(report.lines.length ? report.lines : ["No test since Discord was opened"]).join("\n");
    }

    // ------------------------------------------------------------------
    // Send history, newest first. Stays on the phone.

    function addHistory(schedule, details) {
        var entry = {
            id: newId(),
            at: Date.now(),
            channel: schedule.channelName ? "#" + schedule.channelName : "no channel",
            server: schedule.guildName,
            text: details.text ? preview(details.text, 80) : "",
            test: !!details.test,
            status: details.status,
            error: details.error || null
        };
        update({ history: [entry].concat(state.history).slice(0, MAX_HISTORY) });
        return entry.id;
    }

    function setHistory(id, status, error) {
        update({
            history: state.history.map(function (e) {
                if (e.id !== id) return e;
                return { id: e.id, at: e.at, channel: e.channel, server: e.server, text: e.text, test: e.test, status: status, error: error || null };
            })
        });
    }

    // ------------------------------------------------------------------
    // Channel checks

    function getChannel(channelId) {
        var channels = store("ChannelStore");
        if (!channels || typeof channels.getChannel !== "function") throw new Error("This Discord version is missing the channel list. Update Distra or this plugin.");
        return channels.getChannel(channelId);
    }

    /** true or false when Discord can tell, null when it cannot. */
    function canWrite(channel) {
        try {
            var permission = common().constants.Permissions.SEND_MESSAGES;
            var permissions = store("PermissionStore");
            if (permission == null || !permissions || typeof permissions.can !== "function") return null;
            return !!permissions.can(permission, channel);
        } catch (e) {
            return null;
        }
    }

    /** Returns a problem in plain words, or null when the schedule can run. */
    function findProblem(schedule) {
        if (!schedule.messageIds.length) return "This schedule has no messages.";
        var split = splitProblem(schedule.minutes, schedule.messageIds.length);
        if (split) return split;
        if (!schedule.channelId) return "No channel is selected.";
        var channel;
        try {
            channel = getChannel(schedule.channelId);
        } catch (e) {
            return e.message;
        }
        if (!channel) return "The channel no longer exists, or you cannot see it anymore.";
        if (canWrite(channel) === false) return "You do not have permission to write in this channel.";
        return null;
    }

    function listGuilds() {
        var guilds = store("GuildStore");
        if (!guilds || typeof guilds.getGuilds !== "function") throw new Error("The server list could not be read.");
        var all = guilds.getGuilds() || {};
        return Object.keys(all).map(function (id) {
            return { id: id, label: String(all[id].name || id) };
        }).sort(function (a, b) { return a.label.localeCompare(b.label); });
    }

    function listChannels(guildId) {
        var channels = store("GuildChannelStore");
        if (!channels || typeof channels.getChannels !== "function") throw new Error("The channel list could not be read.");
        var data = channels.getChannels(guildId) || {};
        return (data.SELECTABLE || []).map(function (entry) {
            return (entry && entry.channel) || entry;
        }).filter(function (channel) {
            // Forum (15) and media (16) channels have no message box of their own.
            return channel && channel.id && channel.type !== 15 && channel.type !== 16;
        }).map(function (channel) {
            return { id: channel.id, label: "#" + channel.name, name: channel.name, locked: canWrite(channel) === false };
        });
    }

    // ------------------------------------------------------------------
    // Opening the channel and filling the message box
    //
    // 1. If the box is not on screen yet and its draft is empty, the message is
    //    saved as the channel's draft. Discord puts the draft in the box itself.
    // 2. Once the box exists and is still empty, its own setText is used, with
    //    a few tries, and getText tells if it worked.
    // 3. Only when that fails, you are offered a copy to paste.

    var alive = false;
    var run = 0; // Changes on every start and stop, so old callbacks do nothing.
    var waits = [];

    /** A timeout that is cancelled when the plugin stops. */
    function wait(ms, callback) {
        var mine = run;
        var id = setTimeout(function () {
            waits = waits.filter(function (other) { return other !== id; });
            if (alive && mine === run) callback();
        }, ms);
        waits.push(id);
        return id;
    }

    /** Checks `test` every `every` ms, up to `limit` ms, then calls done(true or false). */
    function until(test, every, limit, done) {
        var left = limit;
        (function step() {
            var ok = false;
            try { ok = !!test(); } catch (e) { ok = false; }
            if (ok) return done(true);
            if (left <= 0) return done(false);
            left -= every;
            wait(every, step);
        })();
    }

    function isOpen(channelId) {
        var selected = store("SelectedChannelStore");
        return !!selected && selected.getChannelId() === channelId;
    }

    /** Discord's saved draft for a channel. null means it cannot be read. */
    function currentDraft(channelId) {
        try {
            var draft = store("DraftStore").getDraft(channelId, CHANNEL_MESSAGE);
            return typeof draft === "string" ? draft : "";
        } catch (e) {
            return null;
        }
    }

    function saveDraft(channelId, text) {
        var drafts = byProps("saveDraft", "changeDraft");
        if (!drafts) throw new Error("Draft module not found");
        drafts.saveDraft(channelId, text, CHANNEL_MESSAGE);
    }

    /** The message box of a channel that is on screen, or null. */
    function findBox(boxes, channelId) {
        var box = null;
        try {
            if (typeof boxes.getBestActiveInputForChannelId === "function") box = boxes.getBestActiveInputForChannelId(channelId);
        } catch (e) { /* the plain lookup below may still work */ }
        return box || boxes.getChatInputRef(channelId, 0) || null;
    }

    /** Text in the message box. null means it cannot be read. */
    function read(box) {
        try {
            var text = box.getText();
            return typeof text === "string" ? text : null;
        } catch (e) {
            return null;
        }
    }

    /** True when the box holds the message, alone or as the last lines. */
    function holds(boxText, text) {
        var all = String(boxText || "").replace(/\r\n?/g, "\n").trim();
        var wanted = text.replace(/\r\n?/g, "\n").trim();
        return all === wanted || all.slice(-(wanted.length + 1)) === "\n" + wanted;
    }

    function isEditing(channelId) {
        try {
            return store("EditMessageStore").getEditingMessage(channelId) != null;
        } catch (e) {
            return false;
        }
    }

    function offerCopy(title, text) {
        note("Result", "not filled (" + title + ")");
        alertBox(title, "You can copy the message and paste it yourself. The test report helps to find out why.", [
            { text: "Close", style: "cancel" },
            { text: "Copy message", onPress: function () { copy(text); } },
            { text: "Copy test report", onPress: function () { copy(reportText()); } }
        ]);
    }

    function filled(testing, result) {
        note("Result", result);
        if (!testing) return toast("Message ready. Press Send when you want.", "ChatIcon");
        alertBox("Test passed", "Your message is in the message box. Nothing was sent. If you still see settings, close them to see the channel.", [
            { text: "OK", style: "cancel" },
            { text: "Copy test report", onPress: function () { copy(reportText()); } }
        ]);
    }

    /** Puts the message in a box that is empty. Checks again right before writing. */
    function writeEmpty(boxes, channelId, text, testing, attempt) {
        var box = isOpen(channelId) ? findBox(boxes, channelId) : null;
        if (!box) return offerCopy("The channel is not open anymore", text);
        var before = read(box);
        if (before === null || before.trim()) return write(boxes, channelId, text, testing);
        try {
            if (typeof box.setText === "function") {
                note("Try " + attempt, "setText");
                box.setText(text);
            } else {
                note("Try " + attempt, "insertText");
                box.insertText(text, 0, false, undefined, 0);
            }
        } catch (e) {
            note("Try " + attempt, "failed, " + reason(e, text));
            log("Could not fill the message box", e);
        }
        until(function () {
            var now = read(findBox(boxes, channelId) || box);
            return now !== null && now.trim();
        }, 150, 1500, function (ok) {
            if (ok) return filled(testing, "filled");
            if (attempt < FILL_TRIES) return writeEmpty(boxes, channelId, text, testing, attempt + 1);
            offerCopy("Could not fill the message box", text);
        });
    }

    /** Adds the message after the user's own text, after they agreed. One try, so it is never added twice. */
    function addAfter(boxes, channelId, text, testing) {
        var box = isOpen(channelId) ? findBox(boxes, channelId) : null;
        var before = box ? read(box) : null;
        if (before === null) return offerCopy("The channel is not open anymore", text);
        try {
            note("Add after own text", "insertText");
            box.insertText((before && !/\n$/.test(before) ? "\n" : "") + text, before.length, false, undefined, before.length);
        } catch (e) {
            note("Add after own text", "failed, " + reason(e, text));
            return offerCopy("Could not fill the message box", text);
        }
        until(function () { return holds(read(findBox(boxes, channelId) || box), text); }, 150, 3000, function (ok) {
            if (ok) return filled(testing, "added after own text");
            offerCopy("The message may not have been added", text);
        });
    }

    function write(boxes, channelId, text, testing) {
        var box = isOpen(channelId) ? findBox(boxes, channelId) : null;
        if (!box) return offerCopy("The channel is not open anymore", text);
        if (isEditing(channelId)) {
            note("Message box", "a message is being edited");
            return offerCopy("You are editing a message there", text);
        }
        var existing = read(box);
        if (existing === null) {
            note("Message box", "cannot be read, so it was not touched");
            return offerCopy("Could not check the message box", text);
        }
        if (holds(existing, text)) return filled(testing, "message is in the box");
        if (!existing.trim()) {
            note("Message box", "empty");
            return writeEmpty(boxes, channelId, text, testing, 1);
        }
        note("Message box", "has other text, asking first");
        alertBox("You already have text here", "Your own text stays. Do you want to add the saved message to it?", [
            { text: "Leave it", style: "cancel", onPress: function () { note("Result", "left as it was"); } },
            { text: "Add message", onPress: function () { if (alive) addAfter(boxes, channelId, text, testing); } }
        ]);
    }

    function openAndFill(schedule, index, testing) {
        var problem = findProblem(schedule);
        if (problem) return fail(schedule, problem);
        var text = messageText(schedule, index);
        if (text === null) return fail(schedule, "The message no longer exists.");
        var channelId = schedule.channelId;
        var path = "/channels/" + schedule.guildId + "/" + channelId;
        var drafted = false;
        fillingUntil = Date.now() + FILL_BUSY;
        startReport();

        var boxes = byProps("getChatInputRef");
        note("Message box module", boxes ? "found" : "not found");

        // The draft is used only when no box is showing it and it is empty.
        try {
            if (!(boxes && findBox(boxes, channelId)) && currentDraft(channelId) === "") {
                saveDraft(channelId, text);
                drafted = currentDraft(channelId) === text;
                note("Draft", drafted ? "saved" : "not kept");
            } else {
                note("Draft", "skipped");
            }
        } catch (e) {
            note("Draft", "failed, " + reason(e, text));
        }

        /** Takes back our own draft when the channel did not open. */
        function giveUp(title) {
            try {
                if (drafted && currentDraft(channelId) === text) saveDraft(channelId, "");
            } catch (e) { /* the draft simply stays */ }
            offerCopy(title, text);
        }

        try {
            var router = byProps("transitionToGuild", "transitionTo");
            if (!router) throw new Error("Navigation module not found");
            router.transitionTo(path);
        } catch (e) {
            note("Open channel", "failed, " + reason(e, text));
            log("Could not open the channel", e);
            return giveUp("Could not open the channel");
        }
        until(function () { return isOpen(channelId); }, 250, 8000, function (open) {
            note("Channel open", open ? "yes" : "no");
            if (!open) return giveUp("The channel did not open");
            if (!boxes) return offerCopy("Could not find the message box", text);
            until(function () { return findBox(boxes, channelId); }, 250, 10000, function (shown) {
                note("Message box on screen", shown ? "yes" : "no");
                if (!shown) return offerCopy("The message box did not appear", text);
                // Discord loads the draft into a new box first. Writing earlier would be wiped.
                wait(500, function () { write(boxes, channelId, text, testing); });
            });
        });
    }

    // ------------------------------------------------------------------
    // Sending
    //
    // Uses Discord's own sendMessage. The message box is not used, so the channel
    // does not have to be open and text you are typing is not touched. Each send
    // is tried once: a second try could post the message twice.

    var sending = {}; // By schedule id: the send that is waiting for Discord's answer.

    /** Why Discord refused a message, in a few words. */
    function refusal(error, text) {
        var body = error && error.body;
        var words = reason((body && body.message) || error, text);
        if (words === "[object Object]") words = "Discord did not accept it";
        return error && error.status ? words + " (" + error.status + ")" : words;
    }

    function sendNow(schedule, index, testing) {
        var key = schedule.id;
        if (sending[key]) return testing ? toast("Still sending the last message", "ClockIcon") : undefined;
        var problem = findProblem(schedule);
        var text = messageText(schedule, index);
        if (!problem && text === null) problem = "The message no longer exists.";
        if (problem) return testing ? alertBox("Not ready yet", problem) : fail(schedule, problem);
        var place = "#" + (schedule.channelName || "channel");
        var ticket = {};
        sending[key] = ticket;
        var steps = startReport();
        var entry = addHistory(schedule, { text: text, test: testing, status: "sending" });

        /** True once, for the first answer to this send. */
        function finish() {
            if (sending[key] !== ticket) return false;
            delete sending[key];
            return true;
        }

        function failed(error) {
            if (!finish()) return;
            var why = refusal(error, text);
            note("Result", "not sent, " + why, steps);
            log("Could not send the message", error);
            setHistory(entry, "failed", why);
            if (!testing) return fail(schedule, "The message was not sent: " + why + ".", true);
            alertBox("Not sent", why, [
                { text: "Close", style: "cancel" },
                { text: "Copy test report", onPress: function () { copy(reportText()); } }
            ]);
        }

        function answered(response) {
            if (response && response.ok === false) return failed(response);
            if (!finish()) return;
            var confirmed = !!(response && response.body && response.body.id);
            note("Result", confirmed ? "sent" : "handed to Discord, no confirmation", steps);
            setHistory(entry, confirmed ? "sent" : "unconfirmed");
            toast(confirmed ? "Sent to " + place : "Handed to Discord. Check " + place, "ChatIcon");
        }

        try {
            var actions = byProps("sendMessage", "receiveMessage");
            note("Send module", actions ? "found" : "not found", steps);
            if (!actions) throw new Error("Discord's send function was not found");
            var result = actions.sendMessage(schedule.channelId, {
                content: text,
                tts: false,
                invalidEmojis: [],
                validNonShortcutEmojis: []
            }, true, {});
            note("Send", "called", steps);
            Promise.resolve(result).then(answered, failed);
        } catch (e) {
            return failed(e);
        }
        wait(SEND_LIMIT, function () {
            if (!finish()) return;
            note("Result", "no answer from Discord", steps);
            setHistory(entry, "noanswer");
            toast("No answer from Discord yet. Check " + place, "WarningIcon");
        });
    }

    // ------------------------------------------------------------------
    // Scheduler: one timer, for the soonest send or reminder of any schedule

    var timer = null;
    var ready = false;
    var asking = false;
    var editing = false;
    var fillingUntil = 0;

    function clearTimer() {
        if (timer !== null) clearTimeout(timer);
        timer = null;
    }

    function isActive() {
        try {
            var current = RN().AppState.currentState;
            return current == null || current === "active";
        } catch (e) {
            return true;
        }
    }

    function arm() {
        clearTimer();
        if (!alive || !ready || !state.enabled) return;
        var now = Date.now();
        var soonest = null;
        var changed = false;
        state.schedules.forEach(function (s) {
            if (!s.running) return;
            // No saved time, or the phone's clock was moved back: start a fresh gap.
            var latest = allowedAt(s, now + gapMs(s));
            if (!isTime(s.nextAt) || s.nextAt > latest) {
                s.nextAt = latest;
                changed = true;
            }
            if (soonest === null || s.nextAt < soonest) soonest = s.nextAt;
        });
        if (changed) commit();
        // Long waits are split up; check() simply arms again.
        if (soonest !== null) timer = setTimeout(check, Math.min(Math.max(0, soonest - now), 12 * 60 * MINUTE));
    }

    function check() {
        clearTimer();
        if (!alive || !ready || !state.enabled) return;
        // In the background nothing can be shown. The return to the app checks again.
        if (!isActive()) return;
        var now = Date.now();
        state.schedules.slice().forEach(function (s) {
            if (s.running && isTime(s.nextAt) && s.nextAt <= now) fire(s, now);
        });
        arm();
    }

    /** One schedule is due. */
    function fire(s, now) {
        // Quiet hours or the daily limit: send nothing now.
        var allowed = allowedAt(s, now);
        if (allowed > now) return change(s, { nextAt: allowed });
        var busy = state.autoSend ? !!sending[s.id] : asking || now < fillingUntil;
        if (busy) return change(s, { nextAt: now + RETRY_AFTER });
        var count = s.messageIds.length;
        if (!count) return fail(s, "This schedule has no messages.");
        var index = s.nextIndex % count;
        var late = now - s.nextAt > LATE_AFTER;
        // One send or reminder, however many were missed: the next message in order.
        var planned = (late ? now : s.nextAt) + gapMs(s);
        var today = dayOf(now);
        change(s, {
            nextIndex: (index + 1) % count,
            lastAt: now,
            day: today,
            sentToday: (s.day === today ? s.sentToday : 0) + 1
        });
        change(s, { nextAt: allowedAt(s, Math.max(planned, now + MIN_GAP * MINUTE)) });
        if (state.autoSend) return sendNow(s, index, false);
        remind(s, index, late);
    }

    /** Stops one schedule and says why. `logged` means history already has the error. */
    function fail(s, problem, logged) {
        if (!findSchedule(s.id)) return;
        var current = findSchedule(s.id);
        change(current, { running: false, nextAt: null, lastError: problem });
        if (!logged) addHistory(current, { status: "stopped", error: problem });
        arm();
        alertBox("Auto Messenger stopped", (current.channelName ? "#" + current.channelName + ": " : "") + problem + " Fix it in the plugin settings, then press Start.");
    }

    function remind(s, index, late) {
        var problem = findProblem(s);
        if (problem) return fail(s, problem);
        var place = "#" + (s.channelName || "channel");
        if (state.autoOpen && !late && !editing) {
            toast("Reminder: opening " + place, "ClockIcon");
            return openAndFill(s, index, false);
        }
        asking = true;
        alertBox(late ? "Missed reminder" : "Reminder", "Your message for " + place + " is ready:\n\n" + preview(messageText(s, index) || "", 120), [
            { text: "Skip", style: "cancel", onPress: function () { asking = false; } },
            {
                text: "Open channel",
                onPress: function () {
                    asking = false;
                    if (alive && findSchedule(s.id)) openAndFill(s, index, false);
                }
            }
        ]);
    }

    /** The notice that has to be accepted once, before the first start. */
    function showNotice(then) {
        alertBox("Before you start", RISK_NOTICE, [
            { text: "Cancel", style: "cancel" },
            {
                text: "I understand",
                onPress: function () {
                    update({ acceptedAt: Date.now() });
                    then();
                }
            }
        ]);
    }

    function startSchedule(id) {
        var s = findSchedule(id);
        if (!s) return;
        if (!state.enabled) return toast("Turn Auto Messenger on first", "WarningIcon");
        var problem = findProblem(s);
        if (problem) return alertBox("Cannot start yet", problem);
        if (!state.acceptedAt) return showNotice(function () { startSchedule(id); });
        change(s, { running: true, nextIndex: 0, lastError: null, nextAt: allowedAt(s, Date.now() + gapMs(s)) });
        arm();
        toast((state.autoSend ? "Started. First message at " : "Started. First reminder at ") + clock(s.nextAt), "ClockIcon");
    }

    function stopSchedule(s) {
        change(s, { running: false, nextAt: null });
        arm();
    }

    /** After the interval or a limit changed, a running schedule waits one new gap. */
    function reschedule(s) {
        if (s.running) change(s, { nextAt: allowedAt(s, Date.now() + gapMs(s)) });
        arm();
    }

    function setMinutes(id, minutes) {
        var s = findSchedule(id);
        if (!s) return;
        var problem = splitProblem(minutes, s.messageIds.length);
        if (problem) return alertBox("Not saved", problem);
        change(s, { minutes: minutes });
        reschedule(s);
    }

    function setLimits(id, changes) {
        var s = findSchedule(id);
        if (!s) return;
        change(s, changes);
        reschedule(s);
    }

    /** Adds a saved message to the end of a schedule. false when it does not fit. */
    function addToSchedule(id, messageId) {
        var s = findSchedule(id);
        if (!s || !findMessage(messageId) || s.messageIds.indexOf(messageId) !== -1) return false;
        var problem = splitProblem(s.minutes, s.messageIds.length + 1);
        if (problem) {
            alertBox("Not added to the schedule", problem);
            return false;
        }
        change(s, { messageIds: s.messageIds.concat([messageId]) });
        arm();
        return true;
    }

    function removeFromSchedule(s, messageId) {
        var at = s.messageIds.indexOf(messageId);
        if (at === -1) return;
        var ids = s.messageIds.filter(function (other) { return other !== messageId; });
        var next = at < s.nextIndex ? s.nextIndex - 1 : s.nextIndex;
        change(s, { messageIds: ids, nextIndex: next < ids.length ? next : 0 });
        if (!ids.length && s.running) {
            stopSchedule(s);
            toast("Stopped: the schedule has no messages", "WarningIcon");
        } else {
            arm();
        }
    }

    function moveMessage(s, at, step) {
        var to = at + step;
        if (at < 0 || to < 0 || at >= s.messageIds.length || to >= s.messageIds.length) return;
        var ids = s.messageIds.slice();
        var moved = ids[at];
        ids[at] = ids[to];
        ids[to] = moved;
        change(s, { messageIds: ids });
    }

    function deleteMessage(messageId) {
        state.schedules.forEach(function (s) { removeFromSchedule(s, messageId); });
        update({ messages: state.messages.filter(function (m) { return m.id !== messageId; }) });
    }

    function deleteSchedule(id) {
        update({ schedules: state.schedules.filter(function (s) { return s.id !== id; }) });
        arm();
    }

    // ------------------------------------------------------------------
    // Start and stop

    var appStateSubscription = null;

    function becomeReady() {
        if (!alive || ready) return;
        ready = true;
        if (state.updateNotice) {
            update({ updateNotice: false });
            alertBox("Auto Messenger updated", "Your schedule is stopped. Your messages and settings are kept. Open the plugin settings, tap the schedule, then tap Start.");
        }
        arm();
    }

    /** Discord sends this once it is connected and its lists are filled. */
    function onConnected() { wait(3000, becomeReady); }

    function onAppState(next) {
        if (next === "active") {
            if (ready) check();
        } else if (next === "background") {
            clearTimer();
        }
    }

    function onStart() {
        run += 1;
        alive = true;
        ready = false;
        asking = false;
        editing = false;
        fillingUntil = 0;
        sending = {};
        load();
        common().FluxDispatcher.subscribe("CONNECTION_OPEN", onConnected);
        appStateSubscription = RN().AppState.addEventListener("change", onAppState);
        // Installed or switched on while Discord is already running: no connect event follows.
        wait(1000, function () {
            var users = common().UserStore;
            try {
                if (users.getCurrentUser()) onConnected();
            } catch (e) { /* still starting: CONNECTION_OPEN will come */ }
        });
    }

    function onStop() {
        alive = false;
        ready = false;
        sending = {};
        run += 1;
        clearTimer();
        waits.forEach(function (id) { clearTimeout(id); });
        waits = [];
        try {
            common().FluxDispatcher.unsubscribe("CONNECTION_OPEN", onConnected);
        } catch (e) {
            log("Could not remove the connect listener", e);
        }
        if (appStateSubscription && typeof appStateSubscription.remove === "function") appStateSubscription.remove();
        appStateSubscription = null;
        listeners = [];
    }

    // ------------------------------------------------------------------
    // Settings page, built from the same Discord components Distra's own pages use

    function h() {
        var React = common().React;
        return React.createElement.apply(React, arguments);
    }

    function design() {
        var ui = byProps("TableSwitchRow", "TableRowGroup", "Stack", "TableRow");
        if (!ui) return null;
        var textModule = byProps("Text", "LegacyText");
        return {
            Row: ui.TableRow,
            Switch: ui.TableSwitchRow,
            Group: ui.TableRowGroup,
            Stack: ui.Stack,
            Text: (textModule && textModule.Text) || RN().Text
        };
    }

    function isLight() {
        try {
            return common().ThemeStore.theme === "light";
        } catch (e) {
            return false;
        }
    }

    function palette() {
        return isLight()
            ? { page: undefined, field: "#ffffff", border: "#d4d6da", text: "#1e1f22", faint: "#6d6f78" }
            : { page: "#000000", field: "#0b0b0c", border: "#232428", text: "#f2f3f5", faint: "#80848e" };
    }

    function Field(props) {
        var colors = palette();
        var input = {};
        Object.keys(props).forEach(function (key) { input[key] = props[key]; });
        input.placeholderTextColor = colors.faint;
        input.keyboardAppearance = isLight() ? "light" : "dark";
        input.style = {
            backgroundColor: colors.field,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 12,
            color: colors.text,
            fontSize: 16,
            paddingHorizontal: 14,
            paddingTop: 12,
            paddingBottom: 12,
            minHeight: props.multiline ? 110 : 44,
            maxHeight: props.multiline ? 240 : undefined,
            textAlignVertical: props.multiline ? "top" : "center"
        };
        return h(RN().TextInput, input);
    }

    function rowIcon(ui, assetName) {
        var id = icon(assetName);
        return id === undefined || !ui.Row.Icon ? undefined : h(ui.Row.Icon, { source: id });
    }

    function row(ui, key, label, subLabel, assetName, onPress, extra) {
        var props = { key: key, label: label, subLabel: subLabel || undefined, icon: rowIcon(ui, assetName), onPress: onPress };
        Object.keys(extra || {}).forEach(function (name) { props[name] = extra[name]; });
        return h(ui.Row, props);
    }

    function hint(ui, key, text) {
        return h(ui.Text, { key: key, variant: "text-sm/medium", color: "text-muted" }, text);
    }

    function backRow(ui, onBack, subLabel) {
        return h(ui.Group, { key: "back" }, row(ui, "back", "Back", subLabel || null, "ArrowLargeLeftIcon", onBack));
    }

    function Page(props) {
        var ui = props.ui;
        return h(RN().ScrollView, {
            style: { flex: 1, backgroundColor: palette().page },
            contentContainerStyle: { paddingBottom: 48 },
            keyboardShouldPersistTaps: "handled"
        }, h(ui.Stack, { style: { paddingVertical: 24, paddingHorizontal: 12 }, spacing: 24 }, props.children));
    }

    /** Status rows with the countdown. The one second tick exists only while they are on screen. */
    function Status(props) {
        var React = common().React;
        var tick = React.useReducer(function (n) { return n + 1; }, 0)[1];
        var s = props.schedule;
        var counting = state.enabled && s.running;
        React.useEffect(function () {
            if (!counting) return undefined;
            var id = setInterval(tick, 1000);
            return function () { clearInterval(id); };
        }, [counting]);

        var now = Date.now();
        var count = s.messageIds.length;
        var pause = counting ? pauseReason(s, now) : null;
        var label = !state.enabled ? "Off" : !s.running ? "Stopped" : pause ? "Paused" : "Running";
        var detail = counting ? pause || splitSummary(s) : s.lastError || "Nothing is planned";
        var next = "None";
        if (counting && s.nextAt && count) {
            next = "Message " + (s.nextIndex % count + 1) + " of " + count + ", in " + countdown(s.nextAt - now) + ", at " + clock(s.nextAt);
        }
        var ui = props.ui;
        return h(ui.Group, { title: "Status" },
            row(ui, "status", label, detail, s.lastError && !counting ? "WarningIcon" : "CircleInformationIcon"),
            row(ui, "next", state.autoSend ? "Next message" : "Next reminder", next, "ClockIcon"),
            s.dailyCap ? row(ui, "today", "Today", sentOn(s, now) + " of " + s.dailyCap + " used", "CircleInformationIcon") : null,
            storageError ? row(ui, "storage", "Storage problem", storageError, "WarningIcon") : null
        );
    }

    function Picker(props) {
        var React = common().React;
        var query = React.useState("");
        var ui = props.ui;
        var items = [];
        var error = null;
        try {
            items = props.load();
        } catch (e) {
            error = e.message;
        }
        var needle = query[0].trim().toLowerCase();
        var found = items.filter(function (item) { return item.label.toLowerCase().indexOf(needle) !== -1; });
        var shown = found.slice(0, MAX_ROWS);
        return h(Page, { ui: ui },
            backRow(ui, props.onBack),
            h(Field, { key: "search", placeholder: "Search", value: query[0], onChangeText: query[1], autoCorrect: false, autoCapitalize: "none" }),
            h(ui.Group, { key: "items", title: props.title },
                shown.length ? shown.map(function (item) {
                    return row(ui, item.id, item.label, item.locked ? "You cannot write here" : null, item.id === props.current ? "CheckmarkLargeIcon" : props.icon, function () {
                        if (item.locked) return toast("You cannot write in this channel", "WarningIcon");
                        props.onPick(item);
                    }, { arrow: !!props.arrow });
                }) : row(ui, "none", error || "Nothing found", null, "CircleInformationIcon")
            ),
            found.length > shown.length ? hint(ui, "more", "Showing " + shown.length + " of " + found.length + ". Search to see more.") : null
        );
    }

    function Editor(props) {
        var React = common().React;
        var existing = findMessage(props.messageId);
        var value = React.useState(existing ? existing.text : "");
        var ui = props.ui;
        React.useEffect(function () {
            editing = true;
            return function () { editing = false; };
        }, []);

        function saveMessage() {
            var text = value[0].trim();
            if (!text) return toast("Write a message first", "WarningIcon");
            if (text.length > MAX_LENGTH) return toast("Too long: " + text.length + " of " + MAX_LENGTH + " characters", "WarningIcon");
            if (existing) {
                update({ messages: state.messages.map(function (m) { return m.id === existing.id ? { id: m.id, text: text } : m; }) });
            } else {
                var id = newId();
                update({ messages: state.messages.concat([{ id: id, text: text }]) });
                if (props.scheduleId) addToSchedule(props.scheduleId, id);
            }
            toast("Saved", "CheckmarkLargeIcon");
            props.onDone();
        }

        function remove() {
            alertBox("Delete this message?", "It is removed from every schedule.\n\n" + preview(existing.text, 120), [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Delete",
                    style: "destructive",
                    onPress: function () {
                        deleteMessage(existing.id);
                        props.onDone();
                    }
                }
            ]);
        }

        var size = value[0].trim().length;
        return h(Page, { ui: ui },
            backRow(ui, props.onDone, "Leaves without saving"),
            h(Field, { key: "text", multiline: true, placeholder: "Your message", value: value[0], onChangeText: value[1] }),
            hint(ui, "size", size + " characters" + (size > FREE_LENGTH ? ". More than " + FREE_LENGTH + " needs Nitro." : "")),
            h(ui.Group, { key: "actions" },
                row(ui, "save", "Save", null, "CheckmarkLargeIcon", saveMessage),
                existing ? row(ui, "delete", "Delete", null, "TrashIcon", remove, { variant: "danger" }) : null
            )
        );
    }

    /** Saved messages that are not in the schedule yet. */
    function AddMessage(props) {
        var ui = props.ui;
        var s = props.schedule;
        var free = state.messages.filter(function (m) { return s.messageIds.indexOf(m.id) === -1; });
        return h(Page, { ui: ui },
            backRow(ui, props.onDone),
            h(ui.Group, { key: "items", title: "Add a saved message" },
                free.length ? free.map(function (m) {
                    return row(ui, m.id, preview(m.text, 60), null, "PlusSmallIcon", function () {
                        if (addToSchedule(s.id, m.id)) props.onDone();
                    });
                }) : row(ui, "none", "Nothing left to add", "Use Write new message instead.", "CircleInformationIcon")
            )
        );
    }

    function askCustom(id) {
        var s = findSchedule(id);
        if (!s) return;
        RN().Alert.prompt("Custom interval", "Minutes for one round of all messages (" + MIN_CUSTOM + " to " + MAX_CUSTOM + ")", [
            { text: "Cancel", style: "cancel" },
            {
                text: "Save",
                onPress: function (value) {
                    var result = parseMinutes(value);
                    if (!result.ok) return alertBox("That does not work", result.error);
                    setMinutes(id, result.minutes);
                }
            }
        ], "plain-text", String(s.minutes), "number-pad");
    }

    function askCap(id) {
        var s = findSchedule(id);
        if (!s) return;
        RN().Alert.prompt("Daily send limit", "Most messages per day for this schedule. Enter 0 for no limit.", [
            { text: "Cancel", style: "cancel" },
            {
                text: "Save",
                onPress: function (value) {
                    var text = String(value == null ? "" : value).trim();
                    if (!/^\d+$/.test(text) || Number(text) > MAX_DAILY) return alertBox("That does not work", "Enter a whole number from 0 to " + MAX_DAILY + ".");
                    setLimits(id, { dailyCap: Number(text) });
                }
            }
        ], "plain-text", String(s.dailyCap), "number-pad");
    }

    /** `field` is quietFrom or quietTo. */
    function askTime(id, field) {
        var s = findSchedule(id);
        if (!s) return;
        RN().Alert.prompt(field === "quietFrom" ? "Quiet hours start" : "Quiet hours end", "For example 10:00 PM or 22:00", [
            { text: "Cancel", style: "cancel" },
            {
                text: "Save",
                onPress: function (value) {
                    var time = parseTime(value);
                    if (time === null) return alertBox("That does not work", "Enter a time like 10:00 PM or 22:00.");
                    if (time === (field === "quietFrom" ? s.quietTo : s.quietFrom)) return alertBox("That does not work", "Start and end cannot be the same time.");
                    var changes = {};
                    changes[field] = time;
                    setLimits(id, changes);
                }
            }
        ], "plain-text", timeLabel(s[field]), "default");
    }

    function messageActions(ui, s, at, edit) {
        var id = s.messageIds[at];
        var message = findMessage(id);
        if (!message) return;
        var buttons = [];
        if (at > 0) buttons.push({ text: "Move up", onPress: function () { moveMessage(s, at, -1); } });
        if (at < s.messageIds.length - 1) buttons.push({ text: "Move down", onPress: function () { moveMessage(s, at, 1); } });
        buttons.push({ text: "Edit text", onPress: function () { edit(id); } });
        buttons.push({ text: "Remove from schedule", style: "destructive", onPress: function () { removeFromSchedule(s, id); } });
        buttons.push({ text: "Cancel", style: "cancel" });
        alertBox("Message " + (at + 1), preview(message.text, 120), buttons);
    }

    function SchedulePage(props) {
        var ui = props.ui;
        var go = props.go;
        var s = props.schedule;
        var id = s.id;
        var count = s.messageIds.length;
        var custom = PRESETS.indexOf(s.minutes) === -1;
        var nextPos = s.running && count ? s.nextIndex % count : 0;

        function home() { go({ name: "main" }); }
        function edit(messageId) { go({ name: "editor", scheduleId: id, messageId: messageId }); }
        function confirmDelete() {
            alertBox("Delete this schedule?", "Your saved messages are kept.", [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Delete",
                    style: "destructive",
                    onPress: function () {
                        home();
                        deleteSchedule(id);
                    }
                }
            ]);
        }

        return h(Page, { ui: ui },
            backRow(ui, home),
            h(ui.Group, { key: "run", title: placeName(s) },
                row(ui, "start", s.running ? "Restart" : "Start", s.running ? "Begins again with message 1" : null, "PlayIcon", function () { startSchedule(id); }, { disabled: !state.enabled }),
                row(ui, "stop", "Stop", null, "XSmallIcon", function () {
                    stopSchedule(s);
                    toast("Stopped");
                }, { disabled: !s.running, variant: "danger" })
            ),
            h(Status, { key: "status", ui: ui, schedule: s }),
            h(ui.Group, { key: "channel", title: "Channel" },
                row(ui, "guild", "Server", s.guildName || "Not selected", "ServerIcon", function () { go({ name: "guilds", scheduleId: id }); }, { arrow: true }),
                row(ui, "channel", "Channel", s.channelId ? "#" + s.channelName : "Not selected", "TextIcon", function () {
                    if (!s.guildId) return go({ name: "guilds", scheduleId: id });
                    go({ name: "channels", scheduleId: id, guild: { id: s.guildId, label: s.guildName } });
                }, { arrow: true })
            ),
            h(ui.Group, { key: "messages", title: "Messages, in sending order (" + count + ")" },
                s.messageIds.map(function (messageId, at) {
                    var message = findMessage(messageId);
                    return row(ui, messageId, (at + 1) + ". " + preview(message ? message.text : "", 60), at === nextPos ? "Next" : null, "ChatIcon", function () { messageActions(ui, s, at, edit); });
                }),
                row(ui, "saved", "Add saved message", null, "PlusSmallIcon", function () { go({ name: "add", scheduleId: id }); }, { arrow: true }),
                row(ui, "new", "Write new message", null, "PlusSmallIcon", function () { edit(null); }, { arrow: true })
            ),
            hint(ui, "split", splitSummary(s)),
            h(ui.Group, { key: "interval", title: "Repeat every" },
                PRESETS.map(function (minutes) {
                    return row(ui, "m" + minutes, intervalLabel(minutes), null, s.minutes === minutes ? "CheckmarkLargeIcon" : "ClockIcon", function () { setMinutes(id, minutes); });
                }),
                row(ui, "custom", "Custom", custom ? intervalLabel(s.minutes) : null, custom ? "CheckmarkLargeIcon" : "ClockIcon", function () { askCustom(id); }, { arrow: true })
            ),
            h(ui.Group, { key: "limits", title: "Safety limits" },
                row(ui, "cap", "Daily send limit", s.dailyCap ? s.dailyCap + " per day" : "Off", "WarningIcon", function () { askCap(id); }, { arrow: true }),
                h(ui.Switch, {
                    key: "quiet",
                    label: "Quiet hours",
                    subLabel: s.quietOn ? "Paused from " + timeLabel(s.quietFrom) + " to " + timeLabel(s.quietTo) : "Pause during set hours",
                    value: s.quietOn,
                    onValueChange: function (on) { setLimits(id, { quietOn: on }); }
                }),
                s.quietOn ? row(ui, "from", "Quiet from", timeLabel(s.quietFrom), "ClockIcon", function () { askTime(id, "quietFrom"); }, { arrow: true }) : null,
                s.quietOn ? row(ui, "to", "Quiet until", timeLabel(s.quietTo), "ClockIcon", function () { askTime(id, "quietTo"); }, { arrow: true }) : null
            ),
            h(ui.Group, { key: "test", title: "Test" },
                row(ui, "trysend", "Test send now", "Really sends message " + (nextPos + 1) + " once to the channel.", "ChatIcon", function () { sendNow(s, nextPos, true); }),
                row(ui, "try", "Test fill now", "Opens the channel and fills in the message. Nothing is sent.", "ChatIcon", function () {
                    var problem = findProblem(s);
                    if (problem) return alertBox("Not ready yet", problem);
                    openAndFill(s, nextPos, true);
                }),
                row(ui, "report", "Copy test report", "Steps of the last send or fill. No messages, names or account data.", "CopyIcon", function () { copy(reportText()); })
            ),
            h(ui.Group, { key: "remove" },
                row(ui, "delete", "Delete schedule", null, "TrashIcon", confirmDelete, { variant: "danger" })
            )
        );
    }

    function historyTitle(entry) {
        return STATUS_NAMES[entry.status] + (entry.test ? " (test)" : "") + ", " + entry.channel;
    }

    function historyDetails(entry) {
        var lines = [clock(entry.at)];
        if (entry.server) lines.push("Server: " + entry.server);
        lines.push("Channel: " + entry.channel);
        if (entry.text) lines.push("Message: " + entry.text);
        if (entry.error) lines.push("Error: " + entry.error);
        return lines.join("\n");
    }

    function HistoryPage(props) {
        var ui = props.ui;
        var count = state.history.length;
        function confirmClear() {
            alertBox("Clear the send history?", "This cannot be undone.", [
                { text: "Cancel", style: "cancel" },
                { text: "Clear", style: "destructive", onPress: function () { update({ history: [] }); } }
            ]);
        }
        return h(Page, { ui: ui },
            backRow(ui, props.onDone),
            count ? h(ui.Group, { key: "clear" }, row(ui, "clear", "Clear history", null, "TrashIcon", confirmClear, { variant: "danger" })) : null,
            h(ui.Group, { key: "list", title: "Send history (" + count + ")" },
                count ? state.history.map(function (entry) {
                    var bad = entry.status === "failed" || entry.status === "stopped";
                    return row(ui, entry.id, historyTitle(entry), clock(entry.at) + ". " + (entry.error || entry.text), bad ? "WarningIcon" : "ChatIcon", function () {
                        alertBox(historyTitle(entry), historyDetails(entry));
                    });
                }) : row(ui, "none", "Nothing sent yet", null, "CircleInformationIcon")
            )
        );
    }

    function scheduleSummary(s) {
        if (state.enabled && s.running) {
            var pause = pauseReason(s, Date.now());
            return (pause ? "Paused: " + pause + ". " : "Running, next at " + clock(s.nextAt) + ". ") + splitSummary(s);
        }
        return (s.lastError ? "Stopped: " + s.lastError : "Stopped") + ". " + splitSummary(s);
    }

    function Main(props) {
        var ui = props.ui;
        var go = props.go;

        function addSchedule() {
            var s = newSchedule();
            update({ schedules: state.schedules.concat([s]) });
            go({ name: "schedule", scheduleId: s.id });
        }

        return h(Page, { ui: ui },
            h(ui.Group, { key: "main" },
                h(ui.Switch, {
                    key: "enabled",
                    label: "Auto Messenger",
                    subLabel: state.autoSend ? "Sends your messages on a schedule." : "Fills in your messages. You press Send yourself.",
                    icon: rowIcon(ui, "ClockIcon"),
                    value: state.enabled,
                    onValueChange: function (on) {
                        if (!on) state.schedules.forEach(function (s) { stopSchedule(s); });
                        update({ enabled: on });
                    }
                })
            ),
            h(ui.Group, { key: "schedules", title: "Schedules (" + state.schedules.length + ")" },
                state.schedules.map(function (s) {
                    return row(ui, s.id, placeName(s), scheduleSummary(s), s.running ? "PlayIcon" : "ClockIcon", function () { go({ name: "schedule", scheduleId: s.id }); }, { arrow: true });
                }),
                row(ui, "add", "Add schedule", "One channel, one interval, one or more messages", "PlusSmallIcon", addSchedule)
            ),
            h(ui.Group, { key: "messages", title: "Saved messages (" + state.messages.length + ")" },
                state.messages.map(function (m) {
                    return row(ui, m.id, preview(m.text, 60), null, "ChatIcon", function () { go({ name: "editor", messageId: m.id }); }, { arrow: true });
                }),
                row(ui, "add", "Add message", null, "PlusSmallIcon", function () { go({ name: "editor", messageId: null }); })
            ),
            h(ui.Group, { key: "options", title: "When it is time" },
                h(ui.Switch, {
                    key: "send",
                    label: "Send automatically",
                    subLabel: "On: sends from your account. Off: only fills in the message.",
                    value: state.autoSend,
                    onValueChange: function (on) { update({ autoSend: on }); }
                }),
                state.autoSend ? null : h(ui.Switch, {
                    key: "auto",
                    label: "Open the channel automatically",
                    subLabel: "Off: asks you first. Missed reminders always ask first.",
                    value: state.autoOpen,
                    onValueChange: function (on) { update({ autoOpen: on }); }
                })
            ),
            h(ui.Group, { key: "more" },
                row(ui, "history", "Send history", state.history.length ? historyTitle(state.history[0]) : "Nothing sent yet", "CircleInformationIcon", function () { go({ name: "history" }); }, { arrow: true }),
                row(ui, "report", "Copy test report", "Steps of the last send or fill. No messages, names or account data.", "CopyIcon", function () { copy(reportText()); })
            ),
            storageError ? hint(ui, "storage", storageError) : null,
            hint(ui, "note", "Version " + META.version + ". Works only while Discord is open. If messages are missed, each schedule sends one when you come back.")
        );
    }

    function Settings() {
        var React = common().React;
        var redraw = React.useReducer(function (n) { return n + 1; }, 0)[1];
        var view = React.useState({ name: "main" });
        // Opened while the plugin is switched off: read the saved data first.
        if (!loaded) load();
        React.useEffect(function () {
            listeners.push(redraw);
            becomeReady();
            return function () { listeners = listeners.filter(function (l) { return l !== redraw; }); };
        }, []);

        var ui = design();
        if (!ui) return h(RN().Text, { style: { color: "#f2f3f5", backgroundColor: "#000000", padding: 24 } }, "Auto Messenger could not find Discord's settings components. Update Distra or this plugin.");

        var current = view[0];
        var go = view[1];
        function home() { go({ name: "main" }); }

        if (current.name === "history") return h(HistoryPage, { key: "history", ui: ui, onDone: home });

        var schedule = current.scheduleId ? findSchedule(current.scheduleId) : null;
        function back() {
            if (schedule) return go({ name: "schedule", scheduleId: schedule.id });
            home();
        }

        if (current.name === "editor") {
            return h(Editor, { key: "editor", ui: ui, messageId: current.messageId, scheduleId: schedule ? schedule.id : null, onDone: back });
        }
        if (!schedule) return h(Main, { key: "main", ui: ui, go: go });

        if (current.name === "guilds") {
            return h(Picker, {
                key: "guilds", ui: ui, title: "Choose a server", icon: "ServerIcon", arrow: true, current: schedule.guildId, load: listGuilds, onBack: back,
                onPick: function (guild) { go({ name: "channels", scheduleId: schedule.id, guild: guild }); }
            });
        }
        if (current.name === "channels") {
            var guild = current.guild;
            return h(Picker, {
                key: "channels", ui: ui, title: "Channels in " + guild.label, icon: "TextIcon", current: schedule.channelId,
                load: function () { return listChannels(guild.id); },
                onBack: back,
                onPick: function (channel) {
                    change(schedule, { guildId: guild.id, guildName: guild.label, channelId: channel.id, channelName: channel.name, lastError: null });
                    back();
                }
            });
        }
        if (current.name === "add") return h(AddMessage, { key: "add", ui: ui, schedule: schedule, onDone: back });
        return h(SchedulePage, { key: "schedule" + schedule.id, ui: ui, go: go, schedule: schedule });
    }

    globalThis.enmity.plugins.registerPlugin({
        name: META.name,
        version: META.version,
        description: META.description,
        onStart: onStart,
        onStop: onStop,
        getSettingsPanel: function () { return h(Settings); }
    });
})();
