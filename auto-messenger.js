/*
 * Auto Messenger for Distra (Discord on iOS)
 *
 * Sends your saved message to the channel you picked, on a schedule, from your
 * own account. With "Send automatically" off it only opens the channel and puts
 * the message in the message box, and you press Send yourself.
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
        version: "1.2.0",
        description: "Sends a saved message to a channel on a schedule, or fills it in for you to send."
    };

    var MINUTE = 60 * 1000;
    var PRESETS = [5, 10, 15, 30, 60];
    var MIN_CUSTOM = 1;
    var MAX_CUSTOM = 7 * 24 * 60;
    var MAX_LENGTH = 4000;
    var FREE_LENGTH = 2000;
    var LATE_AFTER = 30 * 1000;
    var SEND_LIMIT = 30 * 1000;
    var MAX_ROWS = 100;
    var FILL_TRIES = 3;
    var CHANNEL_MESSAGE = 0; // DraftType.ChannelMessage in Discord's DraftStore

    var STORE_FILE = META.name;
    var STORE_KEY = "state";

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

    function defaults() {
        return {
            enabled: true,
            running: false,
            autoSend: true,
            autoOpen: true,
            messages: [],
            selectedId: null,
            guildId: null,
            guildName: null,
            channelId: null,
            channelName: null,
            minutes: 30,
            nextAt: null,
            lastAt: null,
            lastError: null
        };
    }

    var state = defaults();
    var storageError = null;
    var listeners = [];

    function isId(value) { return typeof value === "string" && /^\d{15,25}$/.test(value); }
    function isTime(value) { return typeof value === "number" && isFinite(value) && value > 0; }
    function textOrNull(value) { return typeof value === "string" && value ? value : null; }

    /** Turns whatever was saved into a valid state, dropping only the broken parts. */
    function clean(raw) {
        var s = defaults();
        if (!raw || typeof raw !== "object") return s;
        if (typeof raw.enabled === "boolean") s.enabled = raw.enabled;
        if (typeof raw.autoSend === "boolean") s.autoSend = raw.autoSend;
        if (typeof raw.autoOpen === "boolean") s.autoOpen = raw.autoOpen;
        if (Array.isArray(raw.messages)) {
            s.messages = raw.messages.filter(function (m) {
                return m && typeof m.id === "string" && typeof m.text === "string" && m.text.trim();
            }).map(function (m) { return { id: m.id, text: m.text }; });
        }
        if (s.messages.some(function (m) { return m.id === raw.selectedId; })) s.selectedId = raw.selectedId;
        if (isId(raw.guildId)) {
            s.guildId = raw.guildId;
            s.guildName = textOrNull(raw.guildName);
            if (isId(raw.channelId)) {
                s.channelId = raw.channelId;
                s.channelName = textOrNull(raw.channelName);
            }
        }
        if (parseMinutes(raw.minutes).ok) s.minutes = Number(raw.minutes);
        if (isTime(raw.nextAt)) s.nextAt = raw.nextAt;
        if (isTime(raw.lastAt)) s.lastAt = raw.lastAt;
        s.lastError = textOrNull(raw.lastError);
        s.running = raw.running === true && s.enabled;
        return s;
    }

    function load() {
        try {
            state = clean(globalThis.enmity.settings.get(STORE_FILE, STORE_KEY, null));
            storageError = null;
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

    function update(changes) {
        Object.keys(changes).forEach(function (key) { state[key] = changes[key]; });
        save();
        listeners.slice().forEach(function (listener) { listener(); });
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

    function pad(n) { return n < 10 ? "0" + n : String(n); }

    function countdown(ms) {
        var total = Math.max(0, Math.ceil(ms / 1000));
        var h = Math.floor(total / 3600);
        var m = Math.floor((total % 3600) / 60);
        var s = total % 60;
        return h ? h + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
    }

    function clock(time) {
        var d = new Date(time);
        var h = d.getHours();
        var label = (h % 12 || 12) + ":" + pad(d.getMinutes()) + (h < 12 ? " AM" : " PM");
        var today = new Date().toDateString() === d.toDateString();
        return today ? label : (d.getMonth() + 1) + "/" + d.getDate() + ", " + label;
    }

    function preview(text, length) {
        var line = text.replace(/\s+/g, " ").trim();
        return line.length > length ? line.slice(0, length - 1) + "\u2026" : line;
    }

    function selectedMessage() {
        return state.messages.filter(function (m) { return m.id === state.selectedId; })[0] || null;
    }

    // ------------------------------------------------------------------
    // Test report: the steps of the last fill or send, kept in memory only. It
    // never holds message text, server or channel names, ids or account data.

    var report = [];
    var reportStart = 0;

    function startReport() {
        report = [];
        reportStart = Date.now();
    }

    function note(step, result) {
        if (report.length < 40) report.push("+" + ((Date.now() - reportStart) / 1000).toFixed(1) + "s " + step + ": " + result);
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
        return lines.concat(report.length ? report : ["No test since Discord was opened"]).join("\n");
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

    /** Returns a problem in plain words, or null when a reminder can be shown. */
    function findProblem() {
        if (!selectedMessage()) return "No message is selected.";
        if (!state.channelId) return "No channel is selected.";
        var channel;
        try {
            channel = getChannel(state.channelId);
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

    function openAndFill(testing) {
        var problem = findProblem();
        if (problem) return fail(problem);
        var text = selectedMessage().text;
        var channelId = state.channelId;
        var path = "/channels/" + state.guildId + "/" + channelId;
        var drafted = false;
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

    var sending = null; // The send that is waiting for Discord's answer.

    /** Why Discord refused a message, in a few words. */
    function refusal(error, text) {
        var body = error && error.body;
        var words = reason((body && body.message) || error, text);
        if (words === "[object Object]") words = "Discord did not accept it";
        return error && error.status ? words + " (" + error.status + ")" : words;
    }

    function sendNow(testing) {
        if (sending) return testing ? toast("Still sending the last message", "ClockIcon") : undefined;
        var problem = findProblem();
        if (problem) return testing ? alertBox("Not ready yet", problem) : fail(problem);
        var text = selectedMessage().text;
        var place = "#" + (state.channelName || "channel");
        var ticket = {};
        sending = ticket;
        startReport();

        /** True once, for the first answer to this send. */
        function finish() {
            if (sending !== ticket) return false;
            sending = null;
            return true;
        }

        function failed(error) {
            if (!finish()) return;
            var why = refusal(error, text);
            note("Result", "not sent, " + why);
            log("Could not send the message", error);
            if (!testing) return fail("The message was not sent: " + why + ".");
            alertBox("Not sent", why, [
                { text: "Close", style: "cancel" },
                { text: "Copy test report", onPress: function () { copy(reportText()); } }
            ]);
        }

        function answered(response) {
            if (response && response.ok === false) return failed(response);
            if (!finish()) return;
            var confirmed = !!(response && response.body && response.body.id);
            note("Result", confirmed ? "sent" : "handed to Discord, no confirmation");
            toast(confirmed ? "Sent to " + place : "Handed to Discord. Check " + place, "ChatIcon");
        }

        try {
            var actions = byProps("sendMessage", "receiveMessage");
            note("Send module", actions ? "found" : "not found");
            if (!actions) throw new Error("Discord's send function was not found");
            var result = actions.sendMessage(state.channelId, {
                content: text,
                tts: false,
                invalidEmojis: [],
                validNonShortcutEmojis: []
            }, true, {});
            note("Send", "called");
            Promise.resolve(result).then(answered, failed);
        } catch (e) {
            return failed(e);
        }
        wait(SEND_LIMIT, function () {
            if (!finish()) return;
            note("Result", "no answer from Discord");
            toast("No answer from Discord yet. Check " + place, "WarningIcon");
        });
    }

    // ------------------------------------------------------------------
    // Scheduler: one timer, for the next send or reminder only

    var timer = null;
    var ready = false;
    var asking = false;
    var editing = false;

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
        if (!alive || !ready || !state.enabled || !state.running) return;
        var now = Date.now();
        var length = state.minutes * MINUTE;
        // No saved time, or the phone's clock was moved back: start a fresh interval.
        if (!isTime(state.nextAt) || state.nextAt > now + length) update({ nextAt: now + length });
        // Long waits are split up; check() simply arms again.
        timer = setTimeout(check, Math.min(Math.max(0, state.nextAt - now), 12 * 60 * MINUTE));
    }

    function check() {
        clearTimer();
        if (!alive || !ready || !state.enabled || !state.running) return;
        // In the background nothing can be shown. The return to the app checks again.
        if (!isActive()) return;
        var now = Date.now();
        if (!isTime(state.nextAt) || state.nextAt > now) return arm();
        var late = now - state.nextAt > LATE_AFTER;
        // One send or reminder, however many were missed, then a full interval from now.
        update({ nextAt: now + state.minutes * MINUTE, lastAt: now });
        arm();
        if (state.autoSend) return sendNow(false);
        remind(late);
    }

    function fail(problem) {
        clearTimer();
        update({ running: false, nextAt: null, lastError: problem });
        alertBox("Auto Messenger stopped", problem + " Fix it in the plugin settings, then press Start.");
    }

    function remind(late) {
        if (asking) return;
        var problem = findProblem();
        if (problem) return fail(problem);
        var place = "#" + (state.channelName || "channel");
        if (state.autoOpen && !late && !editing) {
            toast("Reminder: opening " + place, "ClockIcon");
            return openAndFill(false);
        }
        asking = true;
        alertBox(late ? "Missed reminder" : "Reminder", "Your message for " + place + " is ready:\n\n" + preview(selectedMessage().text, 120), [
            { text: "Skip", style: "cancel", onPress: function () { asking = false; } },
            {
                text: "Open channel",
                onPress: function () {
                    asking = false;
                    if (alive) openAndFill(false);
                }
            }
        ]);
    }

    function startSchedule() {
        if (!state.enabled) return toast("Turn Auto Messenger on first", "WarningIcon");
        var problem = findProblem();
        if (problem) return alertBox("Cannot start yet", problem);
        update({ running: true, nextAt: Date.now() + state.minutes * MINUTE, lastError: null });
        arm();
        toast((state.autoSend ? "Started. First message at " : "Started. Next reminder at ") + clock(state.nextAt), "ClockIcon");
    }

    function stopSchedule() {
        clearTimer();
        update({ running: false, nextAt: null });
    }

    function setMinutes(minutes) {
        update({ minutes: minutes, nextAt: state.running ? Date.now() + minutes * MINUTE : null });
        arm();
    }

    // ------------------------------------------------------------------
    // Start and stop

    var appStateSubscription = null;

    function becomeReady() {
        if (!alive || ready) return;
        ready = true;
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
        sending = null;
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
        sending = null;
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

    function Page(props) {
        var ui = props.ui;
        return h(RN().ScrollView, {
            style: { flex: 1, backgroundColor: palette().page },
            contentContainerStyle: { paddingBottom: 48 },
            keyboardShouldPersistTaps: "handled"
        }, h(ui.Stack, { style: { paddingVertical: 24, paddingHorizontal: 12 }, spacing: 24 }, props.children));
    }

    /** Status row with the countdown. The one second tick exists only while this row is on screen. */
    function Status(props) {
        var React = common().React;
        var tick = React.useReducer(function (n) { return n + 1; }, 0)[1];
        var counting = state.enabled && state.running;
        React.useEffect(function () {
            if (!counting) return undefined;
            var id = setInterval(tick, 1000);
            return function () { clearInterval(id); };
        }, [counting]);

        var label = !state.enabled ? "Off" : counting ? "Running" : "Stopped";
        var ui = props.ui;
        return h(ui.Group, { title: "Status" },
            row(ui, "status", label, counting ? "Every " + intervalLabel(state.minutes) : state.lastError || "Nothing is planned", state.lastError && !counting ? "WarningIcon" : "CircleInformationIcon"),
            row(ui, "next", state.autoSend ? "Next message" : "Next reminder", counting && state.nextAt ? "In " + countdown(state.nextAt - Date.now()) + ", at " + clock(state.nextAt) : "None", "ClockIcon"),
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
            h(ui.Group, { key: "back" }, row(ui, "back", "Back", null, "ArrowLargeLeftIcon", props.onBack)),
            h(Field, { key: "search", placeholder: "Search", value: query[0], onChangeText: query[1], autoCorrect: false, autoCapitalize: "none" }),
            h(ui.Group, { key: "items", title: props.title },
                shown.length ? shown.map(function (item) {
                    return row(ui, item.id, item.label, item.locked ? "You cannot write here" : null, item.id === props.current ? "CheckmarkLargeIcon" : props.icon, function () {
                        if (item.locked) return toast("You cannot write in this channel", "WarningIcon");
                        props.onPick(item);
                    }, { arrow: !!props.arrow });
                }) : row(ui, "none", error || "Nothing found", null, "CircleInformationIcon")
            ),
            found.length > shown.length ? h(ui.Text, { key: "more", variant: "text-sm/medium", color: "text-muted" }, "Showing " + shown.length + " of " + found.length + ". Search to see more.") : null
        );
    }

    function Editor(props) {
        var React = common().React;
        var existing = state.messages.filter(function (m) { return m.id === props.id; })[0];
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
                var id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
                update({ messages: state.messages.concat([{ id: id, text: text }]), selectedId: selectedMessage() ? state.selectedId : id });
            }
            toast("Saved", "CheckmarkLargeIcon");
            props.onDone();
        }

        function remove() {
            alertBox("Delete this message?", preview(existing.text, 120), [
                { text: "Cancel", style: "cancel" },
                {
                    text: "Delete",
                    style: "destructive",
                    onPress: function () {
                        var wasSelected = state.selectedId === existing.id;
                        if (wasSelected && state.running) stopSchedule();
                        update({
                            messages: state.messages.filter(function (m) { return m.id !== existing.id; }),
                            selectedId: wasSelected ? null : state.selectedId
                        });
                        props.onDone();
                    }
                }
            ]);
        }

        var size = value[0].trim().length;
        return h(Page, { ui: ui },
            h(ui.Group, { key: "back" }, row(ui, "back", "Back", "Leaves without saving", "ArrowLargeLeftIcon", props.onDone)),
            h(Field, { key: "text", multiline: true, placeholder: "Your message", value: value[0], onChangeText: value[1] }),
            h(ui.Text, { key: "size", variant: "text-sm/medium", color: "text-muted" }, size + " characters" + (size > FREE_LENGTH ? ". More than " + FREE_LENGTH + " needs Nitro." : "")),
            h(ui.Group, { key: "actions" },
                row(ui, "save", "Save", null, "CheckmarkLargeIcon", saveMessage),
                existing ? row(ui, "use", state.selectedId === existing.id ? "This message is in use" : "Use this message", null, "ChatIcon", function () { update({ selectedId: existing.id }); }) : null,
                existing ? row(ui, "delete", "Delete", null, "TrashIcon", remove, { variant: "danger" }) : null
            )
        );
    }

    function askCustom() {
        RN().Alert.prompt("Custom interval", "Minutes between messages (" + MIN_CUSTOM + " to " + MAX_CUSTOM + ")", [
            { text: "Cancel", style: "cancel" },
            {
                text: "Save",
                onPress: function (value) {
                    var result = parseMinutes(value);
                    if (!result.ok) return alertBox("That does not work", result.error);
                    setMinutes(result.minutes);
                }
            }
        ], "plain-text", String(state.minutes), "number-pad");
    }

    function Main(props) {
        var ui = props.ui;
        var go = props.go;
        var custom = PRESETS.indexOf(state.minutes) === -1;

        return h(Page, { ui: ui },
            h(ui.Group, { key: "main" },
                h(ui.Switch, {
                    key: "enabled",
                    label: "Auto Messenger",
                    subLabel: state.autoSend ? "Sends your message on a schedule." : "Fills in your message. You press Send yourself.",
                    icon: rowIcon(ui, "ClockIcon"),
                    value: state.enabled,
                    onValueChange: function (on) {
                        if (!on) stopSchedule();
                        update({ enabled: on });
                    }
                }),
                row(ui, "start", state.running ? "Restart" : "Start", state.running ? "Begins a new full interval" : null, "PlayIcon", startSchedule, { disabled: !state.enabled }),
                row(ui, "stop", "Stop", null, "XSmallIcon", function () {
                    stopSchedule();
                    toast("Stopped");
                }, { disabled: !state.running, variant: "danger" })
            ),
            h(Status, { key: "status", ui: ui }),
            h(ui.Group, { key: "channel", title: "Channel" },
                row(ui, "guild", "Server", state.guildName || "Not selected", "ServerIcon", function () { go({ name: "guilds" }); }, { arrow: true }),
                row(ui, "channel", "Channel", state.channelId ? "#" + state.channelName : "Not selected", "TextIcon", function () {
                    if (!state.guildId) return go({ name: "guilds" });
                    go({ name: "channels", guild: { id: state.guildId, label: state.guildName } });
                }, { arrow: true })
            ),
            h(ui.Group, { key: "messages", title: "Messages (" + state.messages.length + ")" },
                state.messages.map(function (m) {
                    return row(ui, m.id, preview(m.text, 60), m.id === state.selectedId ? "In use" : null, m.id === state.selectedId ? "CheckmarkLargeIcon" : "ChatIcon", function () { go({ name: "editor", id: m.id }); }, { arrow: true });
                }),
                row(ui, "add", "Add message", null, "PlusSmallIcon", function () { go({ name: "editor", id: null }); })
            ),
            h(ui.Group, { key: "interval", title: "Repeat every" },
                PRESETS.map(function (minutes) {
                    return row(ui, "m" + minutes, intervalLabel(minutes), null, state.minutes === minutes ? "CheckmarkLargeIcon" : "ClockIcon", function () { setMinutes(minutes); });
                }),
                row(ui, "custom", "Custom", custom ? intervalLabel(state.minutes) : null, custom ? "CheckmarkLargeIcon" : "ClockIcon", askCustom, { arrow: true })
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
            h(ui.Group, { key: "test", title: "Test" },
                row(ui, "trysend", "Test send now", "Really sends the message once to the channel.", "ChatIcon", function () { sendNow(true); }),
                row(ui, "try", "Test fill now", "Opens the channel and fills in the message. Nothing is sent.", "ChatIcon", function () {
                    var problem = findProblem();
                    if (problem) return alertBox("Not ready yet", problem);
                    openAndFill(true);
                }),
                row(ui, "report", "Copy test report", "Steps of the last send or fill. No messages, names or account data.", "CopyIcon", function () { copy(reportText()); })
            ),
            h(ui.Text, { key: "note", variant: "text-sm/medium", color: "text-muted" },
                "Version " + META.version + ". Works only while Discord is open. If messages are missed, one is sent when you come back.")
        );
    }

    function Settings() {
        var React = common().React;
        var redraw = React.useReducer(function (n) { return n + 1; }, 0)[1];
        var view = React.useState({ name: "main" });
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

        if (current.name === "guilds") {
            return h(Picker, {
                key: "guilds", ui: ui, title: "Choose a server", icon: "ServerIcon", arrow: true, current: state.guildId, load: listGuilds, onBack: home,
                onPick: function (guild) { go({ name: "channels", guild: guild }); }
            });
        }
        if (current.name === "channels") {
            var guild = current.guild;
            return h(Picker, {
                key: "channels", ui: ui, title: "Channels in " + guild.label, icon: "TextIcon", current: state.channelId,
                load: function () { return listChannels(guild.id); },
                onBack: home,
                onPick: function (channel) {
                    update({ guildId: guild.id, guildName: guild.label, channelId: channel.id, channelName: channel.name, lastError: null });
                    home();
                }
            });
        }
        if (current.name === "editor") return h(Editor, { key: "editor", ui: ui, id: current.id, onDone: home });
        return h(Main, { key: "main", ui: ui, go: go });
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
