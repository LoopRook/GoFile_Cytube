// ==UserScript==
// @name         CyTube GoFile Pro 
// @namespace    http://tampermonkey.net/
// @version      1.6.0
// @description  Queue random videos from your GoFile folders in CyTube, and copy the direct link of a file, or of everything in a folder, with one button on GoFile
// @author       LoopRook
// @match        https://cytu.be/r/*
// @match        https://gofile.io/*
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @connect      api.gofile.io
// @run-at       document-end
// ==/UserScript==

(function() {
    'use strict';

    // Kept as they are now: the channel's own code is loaded later and could put its own versions in their place.
    const JSON = { parse: window.JSON.parse, stringify: window.JSON.stringify }, encodeURIComponent = window.encodeURIComponent, hasOwn = Object.hasOwn;
    const bare = ((plain) => (x) => plain(x, null))(Object.setPrototypeOf); // without what every object has from the page's "Object": a "toJSON" put there would be handed whatever is written down

    // --- CONFIGURATION & STATE ---

    const QUEUE_DELAY_MS = 2500;
    const MAX_HISTORY = 10;

    let GOFILE_TOKEN = GM_getValue("GOFILE_TOKEN", "");
    let FOLDERS = savedFolders();
    let multiFolderCache = {};
    let history = [];
    let openSettings = () => {}; // set on CyTube. A theme may hide the button with the wheel, so the settings open in other ways too
    let settingsSaved = () => {}; // set where a theme is answered: it may ask again whether somebody is logged in
    let pageTemporary = null; // what a theme on this page said about adding videos: true, false, or nothing yet

    // --- WORDS ---
    // Everything the box for a connected folder says. {site} is the name of the service, everywhere the same one.

    const SITE = "Gofile", SITE_ADDRESS = "https://gofile.io/";
    const WORDS = {
        "box.title": "Add a {site} folder",
        "box.text": "Videos from this folder go into this list. Everyone who can see the list can watch them. New videos are added once a day.",
        "box.text.list": "Videos from this folder go into this list. Everyone who can see the list can watch them. New videos are added once a day.",
        "box.text.again": "Paste the address of the same folder again. Then this browser checks it for new videos, too.",
        "box.label": "Folder address",
        "box.help": "Open the folder on {site} and copy the address from your browser\u2019s address bar.",
        "box.own": "Paste the address of the {site} folder. Everyone who can see the list can watch its videos.", // in the browser's own window, when there is no sealed field
        "box.nofield": "The address box didn\u2019t load. Select \u201CAdd folder\u201D to paste the folder address in a small browser window.",
        "box.go": "Add folder",
        "box.cancel": "Cancel",
        "login.title": "Log in to {site} first",
        "login.text": "Open {site} and log in to your Premium account. This box will continue on its own when you\u2019re logged in. Your login stays in this browser.",
        "login.go": "Open {site}",
        "noname": "Unnamed {site} folder", // for one without a name. Its address is never shown: a search of the page finds words in the box, too
        "work.title": "Adding \u201C{name}\u201D",
        "work.look": "Reading the folder\u2026",
        "work.found": "Reading the folder\u2026 {videos} found",
        "work.in": "Reading the folder\u2026 {videos} found in {n} folders",
        "work.text": "Making video links: {n} of {total}",
        "work.save": "Saving the list",
        "work.stop": "Stop",
        "many": "\u201C{name}\u201D has {n} videos. {site} needs a link for each one, so this may take a while.",
        "many.go": "Continue",
        "e.address": "That isn\u2019t a {site} folder address. Copy the address from your browser\u2019s address bar.",
        "e.notfound": "{site} can\u2019t find this folder in your account. Check that it\u2019s in your account, then try again.",
        "e.notyours": "This folder is in another {site} account. Log in to the account that has it, then try again.",
        "e.premium": "Your {site} account isn\u2019t Premium. Log in to a Premium account to add this folder.",
        "e.empty": "\u201C{name}\u201D has no videos. Add videos to the folder, then try again.",
        "e.limit": "{site} asked us to slow down. Nothing was added. Wait a few minutes, then try again.",
        "e.down": "{site} isn\u2019t responding. Nothing was added. Try again later.",
        "e.already": "This folder is already in a list named \u201C{name}\u201D.",
        "e.other": "That\u2019s a different folder. Copy the address of \u201C{name}\u201D and paste it here.",
        "e.locked": "This folder, or a folder in it, is locked. Unlock it on {site}, then try again.",
        "e.toobig": "This folder has more than 5,000 videos. Choose a smaller folder.",
        "e.odd": "{site} didn\u2019t send the whole folder. Nothing was added. Try again in a few minutes.",
        "e.busy": "Another tab is working with {site} right now. Try again in a moment."
    };
    function say(id, values) { // in one go: a folder may have a name like "{n}"
        return WORDS[id].replace(/\{(\w+)\}/g, (all, k) => k === "site" ? SITE : values && k in values ? String(values[k]) : all);
    }

    function savedFolders() { // what is saved may be damaged: then the script still starts
        try { const all = JSON.parse(GM_getValue("FOLDERS", "[]")); return Array.isArray(all) ? all.filter(x => x && typeof x === "object" && x.id) : []; } catch (e) { return []; }
    }

    // --- INITIALIZATION ---

    if (window.location.hostname === 'cytu.be') {
        initCyTubeUI();
        initFolderAnswers();
    } else if (window.location.hostname === 'gofile.io') {
        initGoFileUI();
        keepLogin(true);
        setInterval(() => keepLogin(false), 3000); // logging in doesn't reload the page
    }

    function initCyTubeUI() {
        const uiWrapper = document.createElement('div');
        uiWrapper.style.display = 'inline-flex';
        uiWrapper.style.flexWrap = 'wrap';
        uiWrapper.style.gap = '5px';
        uiWrapper.style.rowGap = '5px';
        uiWrapper.style.marginLeft = '10px';
        uiWrapper.style.alignItems = 'center';
        uiWrapper.style.maxWidth = '100%';

        const folderSelect = document.createElement('select');
        folderSelect.className = 'btn btn-sm btn-default';

        const countInput = document.createElement('input');
        countInput.type = 'number';
        countInput.value = 1;
        countInput.min = 1;
        countInput.max = 50;
        countInput.className = 'btn btn-sm btn-default';
        countInput.style.width = '65px';
        countInput.style.textAlign = 'center';
        countInput.style.padding = '5px';

        const posSelect = document.createElement('select');
        posSelect.className = 'btn btn-sm btn-default';
        posSelect.innerHTML = '<option value="next">Next</option><option value="end">Last</option>';

        const btn = document.createElement('button');
        btn.innerText = 'Queue Random';
        btn.className = 'btn btn-sm btn-success';

        const refreshBtn = document.createElement('button');
        refreshBtn.innerHTML = '🔄';
        refreshBtn.className = 'btn btn-sm btn-info';

        const settingsBtn = document.createElement('button');
        settingsBtn.innerHTML = '⚙️';
        settingsBtn.className = 'btn btn-sm btn-default';

        uiWrapper.append(folderSelect, countInput, posSelect, btn, refreshBtn, settingsBtn);

        const container = document.getElementById('leftcontrols');
        if (container) container.appendChild(uiWrapper);

        const modal = document.createElement('div');
        modal.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:#222;color:#fff;padding:20px;border-radius:8px;z-index:10001;display:none;width:400px;max-width:90%;border:1px solid #444;box-shadow: 0 4px 15px rgba(0,0,0,0.5);box-sizing:border-box;';
        document.body.appendChild(modal);

        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.7);z-index:10000;display:none;';
        document.body.appendChild(overlay);

        let dropped = []; // connections taken away in the open settings; done for good by "Save & Close"
        const inputStyle = 'background:#333;border:1px solid #555;color:#fff;padding:4px;box-sizing:border-box;';

        function updateFolderSelect() {
            folderSelect.innerHTML = '';
            FOLDERS.forEach(f => {
                const opt = document.createElement('option');
                opt.value = f.id;
                opt.innerText = f.name;
                folderSelect.appendChild(opt);
            });
        }

        // The saved token is never put on the page: any other code on the channel could read it there.
        function renderSettings() {
            const typed = modal.querySelector('#gf-token') ? modal.querySelector('#gf-token').value : '';
            modal.innerHTML = `
                <h4 style="margin-top:0">GoFile Settings</h4>
                <label style="display:block;margin-bottom:5px;">API Token:</label>
                <input type="password" id="gf-token" autocomplete="off" placeholder="${GOFILE_TOKEN ? 'Token saved. Type a new one to replace it.' : 'Paste your token'}" style="width:100%;margin-bottom:15px;${inputStyle}">
                <label style="display:block;margin-bottom:5px;">Folders:</label>
                <div id="gf-folder-list" style="max-height:150px;overflow-y:auto;margin-bottom:10px;border:1px solid #444;padding:5px;box-sizing:border-box;"></div>
                <div style="display:flex;gap:5px;margin-bottom:15px;width:100%;">
                    <input type="text" id="new-f-name" placeholder="Name" style="flex:1;min-width:0;${inputStyle}">
                    <input type="text" id="new-f-id" placeholder="ID" style="flex:1;min-width:0;${inputStyle}">
                    <button id="gf-add-folder" class="btn btn-xs btn-primary" style="flex-shrink:0;">Add</button>
                </div>
                <div style="text-align:right;">
                    <button id="gf-save" class="btn btn-sm btn-success">Save & Close</button>
                    <button id="gf-close" class="btn btn-sm btn-danger">Cancel</button>
                </div>
            `;

            modal.querySelector('#gf-token').value = typed;

            const list = modal.querySelector('#gf-folder-list');
            FOLDERS.forEach((f, i) => {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex;justify-content:space-between;margin-bottom:3px;font-size:12px;align-items:center;';
                row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-right:5px;"></span><button data-idx="${i}" class="gf-del btn btn-xs btn-danger" style="padding:0 6px;flex-shrink:0;">X</button>`;
                row.querySelector('span').textContent = f.name;
                list.appendChild(row);
            });

            // Folders a channel's lists may use. Shown only when there are any.
            const connected = connectedFolders().filter(c => !dropped.includes(c.spot));
            if (connected.length) {
                const box = document.createElement('div');
                box.style.cssText = 'margin-bottom:15px;font-size:12px;max-height:110px;overflow-y:auto;';
                const head = document.createElement('div');
                head.style.cssText = 'margin-bottom:5px;font-size:14px;';
                head.textContent = 'Connected to lists:';
                box.appendChild(head);
                connected.forEach(c => {
                    const row = document.createElement('div');
                    row.style.cssText = 'display:flex;justify-content:space-between;margin-bottom:3px;align-items:center;';
                    const label = document.createElement('span');
                    label.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-right:5px;';
                    label.textContent = c.name + ' (channel ' + c.channel + ')';
                    const cut = document.createElement('button');
                    cut.className = 'btn btn-xs btn-danger';
                    cut.style.cssText = 'padding:0 6px;flex-shrink:0;';
                    cut.textContent = 'X';
                    cut.onclick = () => { dropped.push(c.spot); renderSettings(); };
                    row.append(label, cut);
                    box.appendChild(row);
                });
                list.after(box);
            }

            modal.querySelectorAll('.gf-del').forEach(b => b.onclick = (e) => {
                FOLDERS.splice(e.target.dataset.idx, 1);
                renderSettings();
            });

            modal.querySelector('#gf-add-folder').onclick = () => {
                const name = modal.querySelector('#new-f-name').value;
                const id = modal.querySelector('#new-f-id').value;
                if (name && id) {
                    FOLDERS.push({ name, id });
                    renderSettings();
                }
            };

            modal.querySelector('#gf-save').onclick = () => {
                const token = modal.querySelector('#gf-token').value.trim();
                if (token) { // left empty: the saved one stays
                    GOFILE_TOKEN = token;
                    GM_setValue("GOFILE_TOKEN", GOFILE_TOKEN);
                    GM_setValue("GOFILE_TOKEN_REFUSED", false);
                    settingsSaved();
                }
                GM_setValue("FOLDERS", JSON.stringify(FOLDERS));
                if (dropped.length) changeConnected(all => dropped.forEach(spot => { delete all[spot]; }));
                multiFolderCache = {};
                updateFolderSelect();
                closeModal();
            };

            modal.querySelector('#gf-close').onclick = closeModal;
        }

        function closeModal() {
            modal.innerHTML = '';
            modal.style.display = 'none';
            overlay.style.display = 'none';
        }

        openSettings = (note) => {
            if (modal.style.display === 'block') return;
            GOFILE_TOKEN = GM_getValue("GOFILE_TOKEN", "");
            dropped = [];
            modal.style.display = 'block';
            overlay.style.display = 'block';
            renderSettings();
            if (note) {
                const line = document.createElement('p');
                line.style.cssText = 'margin:0 0 12px;color:#ffcf7a;';
                line.textContent = note;
                modal.querySelector('h4').after(line);
            }
        };
        settingsBtn.onclick = () => openSettings();
        if (typeof GM_registerMenuCommand === 'function') GM_registerMenuCommand('GoFile settings (token, folders)', () => openSettings());

        refreshBtn.onclick = () => {
            const folderId = folderSelect.value;
            delete multiFolderCache[folderId];
            history = [];
            refreshBtn.innerText = 'OK';
            setTimeout(() => refreshBtn.innerText = '🔄', 1000);
        };

        btn.onclick = async function() {
            if (!GOFILE_TOKEN || FOLDERS.length === 0) {
                alert("Please configure GoFile API token and Folders in the settings menu.");
                return;
            }
            const folderId = folderSelect.value;
            const amount = parseInt(countInput.value) || 1;
            const position = posSelect.value;

            this.disabled = true;

            if (!multiFolderCache[folderId]) {
                this.innerText = 'Scanning...';
                try {
                    multiFolderCache[folderId] = await performRecursiveScan(folderId, (text) => { this.innerText = text; });
                } catch (e) {
                    resetBtn();
                    alert(e.message);
                    return;
                }
            }

            const folderFiles = multiFolderCache[folderId];

            if (folderFiles.length === 0) {
                alert("No supported video files found.");
                resetBtn();
                return;
            }

            const selected = getWeightedSelection(folderFiles, amount);
            this.innerText = `Queuing ${selected.length}...`;

            for (const file of selected) {
                try {
                    await processFile(file, position);
                } catch (e) {
                    console.error("GoFile Link Error:", file.name, e.message);
                    if (e.final) { alert(e.message); break; }
                }
                await new Promise(r => setTimeout(r, QUEUE_DELAY_MS));
            }
            resetBtn();
        };

        function resetBtn() {
            btn.disabled = false;
            btn.innerText = 'Queue Random';
        }

        updateFolderSelect();
    }

    // --- GOFILE: ONE BUTTON ON EVERY FILE AND FOLDER ---

    function initGoFileUI() {
        const ASK_ABOVE = 50; // a folder that needs more new links than this wants a second press
        const MARK = "gdl-button";
        const running = new Map(); // id -> { stop, label }
        const armed = new Map();   // id -> until when a second press counts as "yes"
        const links = (n) => n + (n === 1 ? " direct link" : " direct links");

        const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

        // Files in name order (2 before 10), then the folders inside, the same way.
        async function filesIn(first, job) {
          const files = first.children.filter((x) => x.type === "file").sort(byName);
          for (const folder of first.children.filter((x) => x.type === "folder" && !x.isRecycle).sort(byName)) {
            if (job.stop) break;
            if (folder.childrenCount === 0) continue;
            files.push(...await filesIn(await readFolder(folder.id), job));
          }
          return files;
        }

        /* ----- one press ----- */

        async function press(id) {
          const now = running.get(id);
          if (now) { now.stop = true; return; }
          const sure = (armed.get(id) || 0) > Date.now();
          armed.delete(id);
          const job = { stop: false, label: "Working\u2026" };
          running.set(id, job);
          paint();
          try {
            const first = await readFolder(id);
            if (first.item.type === "folder") await folder(id, first, job, sure);
            else {
              const old = existingLink(first.item);
              copy(old || await createLink(first.item));
              say(old ? "Copied the direct link it already had." : "Direct link made and copied.");
            }
          } catch (e) {
            say(e.message, true);
          } finally {
            running.delete(id);
            paint();
          }
        }

        async function folder(id, first, job, sure) {
          say("Looking through the folder\u2026");
          const files = await filesIn(first, job);
          if (job.stop) return say("Stopped. Nothing was copied.");
          if (!files.length) return say("There are no files in this folder.", true);
          const missing = files.filter((x) => !existingLink(x)).length;
          if (missing > ASK_ABOVE && !sure) {
            armed.set(id, Date.now() + 20000);
            setTimeout(paint, 20100);
            return say("This will make " + links(missing) + ". Press the button again to go ahead.");
          }
          const ready = [];
          let made = 0, failed = 0, why = "";
          for (const file of files) {
            if (job.stop) break;
            let link = existingLink(file);
            if (!link) {
              try { link = await createLink(file); made++; } catch (e) {
                failed++; why = e.message;
                console.warn("[Gofile Direct Links] " + file.name + ": " + e.message);
                if (e.final) break;
              }
            }
            if (link) ready.push(link);
            job.label = ready.length + " of " + files.length;
            paint();
            if (missing) say("Making links: " + job.label + ". Press again to stop.");
          }
          if (ready.length) copy(ready.join("\n"));
          if (ready.length === files.length) say("Copied " + links(ready.length) + " (" + made + " new, " + (ready.length - made) + " already there).");
          else say((ready.length ? "Copied only " + ready.length + " of " + files.length + " links. " : "Nothing was copied. ") + (failed ? why : "You stopped it.") + (ready.length ? " Press again for the rest." : ""), true);
        }

        function copy(text) { GM_setClipboard(text); }

        /* ----- on the page ----- */

        let note = null, noteTimer = 0;
        function say(text, bad) {
          if (!note) {
            note = document.createElement("div");
            note.id = "gdl-note";
            note.setAttribute("role", "status");
            note.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;max-width:min(90vw,480px);padding:10px 16px;border-radius:12px;" +
              "background:#1e293b;color:#fff;font:500 14px/1.4 Inter,system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.45);pointer-events:none";
            document.body.append(note);
          }
          note.textContent = text;
          note.style.border = "1px solid " + (bad ? "#f87171" : "rgba(255,255,255,.18)");
          note.hidden = false;
          clearTimeout(noteTimer);
          noteTimer = setTimeout(() => { note.hidden = true; }, bad ? 9000 : 6000);
        }

        const ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none">' +
          '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';

        function button(idOf, look, plain) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = MARK + " " + look;
          b.innerHTML = ICON + "<span></span>";
          b.gdlId = idOf;
          b.gdlPlain = plain;
          b.title = plain === "Direct links" ? "Copy the direct links of everything in this folder" : "Copy the direct link";
          // Gofile's own click, touch and menu handling must not see these
          for (const type of ["pointerdown", "contextmenu"]) b.addEventListener(type, (e) => e.stopPropagation());
          b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); const id = idOf(); if (id) press(id); });
          return b;
        }

        const idInAddress = () => (/^\/d\/([^/?#]+)/.exec(location.pathname) || [])[1] || "";
        const SMALL = "btn-secondary shrink-0 !px-2.5 !py-1 text-xs";

        function place() {
          for (const row of document.querySelectorAll(".fm-row[data-id]")) {
            const menu = row.querySelector('[data-action="item-menu"]');
            if (menu && !row.querySelector("." + MARK)) menu.before(button(() => row.dataset.id, SMALL, row.dataset.type === "folder" ? "Direct links" : "Direct link"));
          }
          const header = document.querySelector('#fm-header [data-action="folder-menu"]');
          if (header && idInAddress() && !header.parentNode.querySelector("." + MARK)) header.before(button(idInAddress, SMALL, "Direct links"));
          const single = !document.getElementById("fm-header") && document.querySelector('#page [data-action="properties"]');
          if (single && idInAddress() && !single.parentNode.querySelector("." + MARK)) single.before(button(idInAddress, "btn-secondary w-full sm:w-auto", "Direct link"));
          paint();
        }

        function paint() {
          for (const b of document.querySelectorAll("." + MARK)) {
            const id = b.gdlId && b.gdlId(), job = running.get(id), text = job ? job.label : (armed.get(id) || 0) > Date.now() ? "Press again" : b.gdlPlain;
            if (text && b.lastChild.textContent !== text) b.lastChild.textContent = text;
          }
        }

        let waiting = false;
        new MutationObserver(() => {
          if (waiting) return;
          waiting = true;
          requestAnimationFrame(() => { waiting = false; place(); });
        }).observe(document.body, { childList: true, subtree: true });
        place();
    }

    function getFileKey(filename) {
        return filename.split(/[ .\-_\[\(]/)[0].toLowerCase();
    }

    function getWeightedSelection(available, count) {
        let selected = [];
        let pool = [...available];
        for (let i = 0; i < count; i++) {
            if (pool.length === 0) break;
            let weightedPool = pool.map(file => {
                let weight = 100;
                let key = getFileKey(file.name);
                history.forEach(h => { if (getFileKey(h.name) === key) weight *= 0.1; });
                selected.forEach(s => { if (getFileKey(s.name) === key) weight *= 0.05; });
                return { file, weight };
            });
            let totalWeight = weightedPool.reduce((sum, item) => sum + item.weight, 0);
            let random = Math.random() * totalWeight;
            let current = 0;
            let chosenIndex = 0;
            for (let j = 0; j < weightedPool.length; j++) {
                current += weightedPool[j].weight;
                if (random <= current) { chosenIndex = j; break; }
            }
            let winner = weightedPool[chosenIndex].file;
            selected.push(winner);
            pool.splice(pool.indexOf(winner), 1);
            history.push(winner);
            if (history.length > MAX_HISTORY) history.shift();
        }
        return selected;
    }

    // --- GOFILE'S API ---
    // GoFile blocks addresses that keep hitting its limits. So everything goes through here: one request at a
    // time, a second apart, whatever tab it comes from, and at the first refusal nothing more is sent for ten minutes, from any tab. Connected
    // folders aren't checked by themselves for a day after that, whatever it was that met the refusal.

    const REQUEST_GAP_MS = 1000;
    const COOL_DOWN_MS = 10 * 60 * 1000;
    const REST_MS = 24 * 60 * 60 * 1000;
    const PRESS_MS = 6000; // a press counts as going on until this long after its last request
    const NEVER = 4102444800; // what GoFile itself uses for "does not expire"
    const REASONS = {
        "error-notPremium": "Direct links need a GoFile Premium account.",
        "error-owner": "This isn't yours, so you can't make direct links for it.",
        "error-notOwner": "This isn't yours, so you can't make direct links for it.",
        "error-notFound": "GoFile can't find this any more.",
        "error-token": "GoFile didn't accept your login or token.",
        "error-wrongToken": "GoFile didn't accept your login or token."
    };
    let lastRequest = Promise.resolve();

    // The second between two requests holds for all tabs together. Tabs of one site take turns by a lock, and hold it until their second
    // is nearly over. cytu.be and gofile.io can't see each other's locks, only what this script saves: when the last request was, and who wants to be next.
    // Whoever wants to be writes a mark for the last quarter of the second, and goes if it is still their own then.
    // While a request is under way there is a mark as well, and the other site waits for its end: ten seconds at most, since a tab may be closed in the middle of it.
    const ME = Math.random().toString(36).slice(2), CLAIM_MS = REQUEST_GAP_MS * 0.25, LOCK_WAIT_MS = 45000, RUNNING_MS = 10000;
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const siteLocks = (() => { try { return navigator.locks && typeof navigator.locks.request === "function" ? navigator.locks : null; } catch (e) { return null; } })();
    function toWait() { // how long until a second has passed. A time ahead of the clock doesn't count: then the clock was changed
        const since = Date.now() - (Number(GM_getValue("GOFILE_LAST_REQUEST", 0)) || 0);
        return since >= 0 && since < REQUEST_GAP_MS ? REQUEST_GAP_MS - since : 0;
    }
    function othersRunning() { // on the other site. Of tabs on this one the lock knows better
        try { const r = JSON.parse(GM_getValue("GOFILE_RUNNING", "null")), left = r.until - Date.now(); return r.by !== ME && !(siteLocks && r.site === window.location.hostname) && left > 0 && left <= RUNNING_MS; } catch (e) { return false; }
    }
    function running(on) {
        try { if (on || JSON.parse(GM_getValue("GOFILE_RUNNING", "null")).by === ME) GM_setValue("GOFILE_RUNNING", JSON.stringify(on ? { by: ME, site: window.location.hostname, until: Date.now() + RUNNING_MS } : null)); } catch (e) { /* no mark of mine */ }
    }
    async function myTurn() {
        for (;;) {
            while (othersRunning()) await pause(CLAIM_MS);
            const first = toWait() - CLAIM_MS;
            if (first > 0) await pause(first);
            GM_setValue("GOFILE_NEXT", ME);
            await pause(Math.max(CLAIM_MS, toWait()));
            if (GM_getValue("GOFILE_NEXT", "") !== ME) await pause(CLAIM_MS * (2 + 2 * Math.random())); // somebody else was after me: they go first
            else if (!toWait() && !othersRunning()) { running(true); return GM_setValue("GOFILE_LAST_REQUEST", Date.now()); }
        }
    }
    function paced(run) {
        const go = async () => { await myTurn(); try { return await run(); } finally { GM_setValue("GOFILE_LAST_REQUEST", Date.now()); running(false); } };
        if (!siteLocks) return go();
        return new Promise((yes, no) => {
            let begun = false;
            const begin = () => {
                if (begun) return null;
                begun = true;
                clearTimeout(late);
                const one = go();
                one.then(yes, no);
                return one.catch(() => {}).then(() => pause(REQUEST_GAP_MS - CLAIM_MS)); // whoever is next needs the rest for a mark
            };
            const late = setTimeout(begin, LOCK_WAIT_MS); // nobody holds it this long unless something is wrong. The marks still keep the second
            siteLocks.request("cytube-gofile-request", begin).catch(begin);
        });
    }

    function apiToken() {
        if (window.location.hostname !== 'cytu.be') { // on GoFile: whoever is logged in there
            try {
                const saved = JSON.parse(localStorage.getItem("gofile.accounts"));
                const found = saved.accounts[saved.activeId].token;
                if (found) return found;
            } catch (e) { /* the saved token, then */ }
        }
        return GOFILE_TOKEN = GM_getValue("GOFILE_TOKEN", ""); // it may have been saved in another tab meanwhile
    }

    // On GoFile: keeps the login's token for CyTube, but only when none is saved there, when GoFile has refused the saved one, or for an hour after a folder
    // turned out to need another account. It stays in the script's own storage. fresh: the page has just been opened
    function keepLogin(fresh) {
        try {
            const all = JSON.parse(localStorage.getItem("gofile.accounts")), who = all.accounts[all.activeId], saved = GM_getValue("GOFILE_TOKEN", "");
            if (!who || !who.token || who.tier === "guest") return;
            const refused = GM_getValue("GOFILE_TOKEN_REFUSED", false) === true, asked = Date.now() - (Number(GM_getValue("GOFILE_OTHER_LOGIN", 0)) || 0);
            if (who.token === saved) { // GoFile's own page still uses it, so it is worth another try: one for each time the page is opened
                if (refused && fresh) GM_setValue("GOFILE_TOKEN_REFUSED", false);
                return;
            }
            if (saved && !refused && !(asked >= 0 && asked < 3600000)) return;
            GM_setValue("GOFILE_TOKEN", who.token);
            GM_setValue("GOFILE_TOKEN_REFUSED", false);
            GM_setValue("GOFILE_OTHER_LOGIN", 0);
        } catch (e) { /* not logged in */ }
    }

    function needsLogin() { return !apiToken() || GM_getValue("GOFILE_TOKEN_REFUSED", false) === true; }

    // The only words about a failure that ever leave this script towards the page.
    const CODES = {
        "error-notPremium": "no-premium", "error-owner": "not-yours", "error-notOwner": "not-yours",
        "error-notFound": "not-found", "error-token": "no-token", "error-wrongToken": "no-token"
    };

    function problem(text, stopAll, code) {
        const e = new Error(text);
        e.code = code || "failed";
        e.final = !!stopAll; // true: the next request would get the same answer
        return e;
    }

    function coolingDown() {
        const left = Number(GM_getValue("GOFILE_WAIT_UNTIL", 0)) - Date.now();
        return left > 0 ? problem("GoFile asked to slow down. Nothing is sent to it for another " + Math.ceil(left / 60000) + " min.", true, "slow-down") : null;
    }

    function resting() { // for checks that nobody pressed. A time in the future (the clock was set back) doesn't count
        const since = Date.now() - (Number(GM_getValue("GOFILE_SLOWED_AT", 0)) || 0);
        return since > -COOL_DOWN_MS && since < REST_MS ? problem("GoFile asked to slow down today.", true, "slow-down") : null;
    }

    // job: a check of a connected folder. It waits as long as a person's own press is being worked on, in any tab.
    async function api(path, body, job) {
        if (job) await job.turn();
        else GM_setValue("GOFILE_PRESS_UNTIL", Date.now() + PRESS_MS);
        const mine = lastRequest.then(() => paced(() => {
            if (job && job.stop) throw problem("Stopped.", true, "stopped");
            return request(path, body, !!job);
        }));
        if (!job) mine.catch(() => {}).then(() => GM_setValue("GOFILE_PRESS_UNTIL", Date.now() + PRESS_MS));
        lastRequest = mine.catch(() => {}).then(() => pause(REQUEST_GAP_MS - CLAIM_MS));
        return mine;
    }

    // What Gofile says about a folder names it, and so do the things in it. For a list only this much of it is kept, so that nothing else goes from hand to hand
    function slim(answer) {
        const from = answer.data;
        if (from.directLink) return answer; // a new link: that ID is the link's own
        const to = { type: from.type, name: from.name, canAccess: from.canAccess, childrenCount: from.childrenCount, children: from.children };
        if (from.children && typeof from.children === "object") {
            to.children = {};
            for (const key in from.children) {
                const x = from.children[key];
                to.children[key] = x && typeof x === "object" ? { id: x.id, type: x.type, name: x.name, childrenCount: x.childrenCount, isRecycle: x.isRecycle, directLinks: x.directLinks } : x;
            }
        }
        return { status: answer.status, metadata: answer.metadata, data: to };
    }

    function request(path, body, forList) {
        return new Promise((resolve, reject) => {
            const wait = coolingDown();
            if (wait) return reject(wait);
            const token = apiToken();
            if (!token) return reject(problem("Log in to GoFile first, or enter your API token in the settings on the CyTube page.", true, "no-token"));
            const headers = { "Authorization": `Bearer ${token}` };
            if (body) headers["Content-Type"] = "application/json";
            GM_xmlhttpRequest({
                method: body ? "POST" : "GET",
                url: "https://api.gofile.io" + path,
                headers,
                data: body ? JSON.stringify(body) : undefined,
                timeout: 30000,
                onload: (res) => {
                    let answer = null;
                    try { answer = JSON.parse(res.responseText); } catch (e) { /* not from the API itself */ }
                    let status = (answer && answer.status) || "HTTP " + res.status;
                    if (res.status === 401 && !(status in CODES)) status = "error-token"; // the same refusal in other words
                    if (res.status === 429 || status === "error-rateLimit") {
                        GM_setValue("GOFILE_WAIT_UNTIL", Date.now() + COOL_DOWN_MS);
                        GM_setValue("GOFILE_SLOWED_AT", Date.now());
                        return reject(coolingDown());
                    }
                    if (status === "ok") return resolve(forList && answer.data && typeof answer.data === "object" ? slim(answer) : answer);
                    if (CODES[status] === "no-token" && token === GM_getValue("GOFILE_TOKEN", "")) GM_setValue("GOFILE_TOKEN_REFUSED", true);
                    reject(problem(REASONS[status] || "GoFile said no: " + status, !answer || (status in REASONS && status !== "error-notFound"), CODES[status] || (answer ? "failed" : "unreachable")));
                },
                onerror: () => reject(problem("GoFile can't be reached right now.", true, "unreachable")),
                ontimeout: () => reject(problem("GoFile can't be reached right now.", true, "unreachable"))
            });
        });
    }

    // An existing link is used again only if it works for anybody and hasn't run out.
    function existingLink(item) {
        const empty = (list) => !list || !list.length;
        const good = Object.values(item.directLinks || {}).filter((x) =>
            x && x.directLink && !x.isReqLink && (!x.expireTime || x.expireTime * 1000 > Date.now()) &&
            empty(x.sourceIpsAllowed) && empty(x.domainsAllowed) && empty(x.domainsBlocked) && empty(x.auth));
        good.sort((a, b) => (b.expireTime || NEVER) - (a.expireTime || NEVER)); // the one that lasts longest
        return good.length ? good[0].directLink : "";
    }

    async function createLink(item, job) {
        const answer = await api("/contents/" + encodeURIComponent(item.id) + "/directlinks", { expireTime: NEVER, isReqLink: false }, job);
        if (!answer.data || !answer.data.directLink) throw problem("GoFile didn't send a link back.");
        item.directLinks = Object.assign({}, item.directLinks, { [answer.data.id || "new"]: Object.assign({ expireTime: NEVER }, answer.data) });
        return answer.data.directLink;
    }

    // The item itself and, for a folder, everything directly in it, page by page.
    async function readFolder(id) {
        let item = null, more = true;
        const children = [];
        for (let page = 1; more; page++) {
            const answer = await api("/contents/" + encodeURIComponent(id) + "?page=" + page + "&pageSize=100&sortField=name&sortDirection=1");
            item = item || answer.data;
            if (answer.data.canAccess === false) throw problem("This is locked.");
            children.push(...Object.values(answer.data.children || {}));
            more = !!(answer.metadata && answer.metadata.hasNextPage);
        }
        return { item, children };
    }

    async function performRecursiveScan(rootId, onStatus) {
        const allVideos = [];
        const foldersToScan = [rootId];
        while (foldersToScan.length > 0) {
            let found;
            try { found = (await readFolder(foldersToScan.shift())).children; }
            catch (e) {
                if (e.final) throw e; // no point in asking about the next folder
                continue;
            }
            for (const child of found) {
                if (child.type === 'file' && /\.(mp4|webm|mkv|mov)$/i.test(child.name)) allVideos.push(child);
                else if (child.type === 'folder' && child.childrenCount !== 0) foldersToScan.push(child.id);
            }
            if (onStatus) onStatus(`Scanning (${allVideos.length} found)...`);
        }
        return allVideos;
    }

    async function processFile(file, position) {
        const link = existingLink(file) || await createLink(file);
        const socket = unsafeWindow.socket;
        if (!socket || !socket.connected) throw problem("CyTube isn't connected right now.", true);
        socket.emit("queue", { type: "fi", id: link, title: file.name, pos: position, temp: pageTemporary === true });
    }

    // --- CONNECTED FOLDERS: THIS SCRIPT ANSWERS A THEME ---
    // A theme on the channel page may ask what is in a folder that was connected to a list. Any code on that page can
    // read these messages and write its own. So: the token has no place in them, a folder is known by a random key
    // only, a key works in this browser and channel only after a person has typed the folder's address into this script's
    // own closed box and pressed "Add folder" there: no address ever comes from the page, and none goes to it. Nothing from
    // GoFile is passed on whole, not even its words for an error.

    const CONNECTED = "CONNECTED"; // stored: { "channel key": { id, name, at } }

    function connectedAll() {
        try {
            const all = JSON.parse(GM_getValue(CONNECTED, "{}"));
            return bare(all && typeof all === "object" && !Array.isArray(all) ? all : {});
        } catch (e) { return {}; }
    }

    function connectedFolders() {
        const all = connectedAll();
        return Object.keys(all).filter(spot => all[spot] && typeof all[spot].id === "string")
            .map(spot => ({ spot, channel: spot.split(" ")[0], name: String(all[spot].name || say("noname")) }));
    }

    function changeConnected(change) { // read again first: another tab may have changed it
        const all = connectedAll();
        change(all);
        for (const key in all) if (all[key] && typeof all[key] === "object") bare(all[key]);
        GM_setValue(CONNECTED, JSON.stringify(bare(all)));
    }

    // Everything in a folder and in the folders inside, or an error. Never a part that looks like the whole:
    // half an answer taken for a full one would mark videos as missing that are still there.
    async function readStrict(rootId, job, seen) { // seen(name, videos, folders): after every answer, how many there are so far. How many there will be nobody knows: GoFile tells it folder by folder
        const MOST_FILES = 5000, MOST_FOLDERS = 500;
        const half = () => problem("GoFile's answer isn't complete.", true, "incomplete");
        const files = [], known = { __proto__: null, [rootId]: true }, todo = [];
        let name = "", items = 0, folders = 0;
        for (let here = { id: rootId, path: "" }; here; here = todo.shift()) {
            folders++;
            let count = null, read = 0;
            for (let page = 1, more = true; more; page++) {
                const answer = await api("/contents/" + encodeURIComponent(here.id) + "?page=" + page + "&pageSize=100&sortField=name&sortDirection=1", null, job);
                const data = answer.data;
                if (!data || typeof data !== "object") throw half();
                if (data.canAccess === false) throw problem("This is locked.", true, "locked");
                if (data.type !== "folder") throw here.id === rootId ? problem("This isn't a folder.", true, "not-a-folder") : half();
                if (page === 1 && here.id === rootId) name = String(data.name || "");
                if (typeof data.childrenCount === "number") {
                    if (count !== null && count !== data.childrenCount) throw half(); // it changed while we were reading
                    count = data.childrenCount;
                }
                if (!data.children || typeof data.children !== "object") {
                    if (count !== 0) throw half();
                    data.children = {};
                }
                const children = Object.values(data.children);
                more = answer.metadata && answer.metadata.hasNextPage;
                if (typeof more !== "boolean") throw half(); // not said is not "no more"
                if (more && !children.length) throw half();
                for (const child of children) {
                    if (!child || typeof child.id !== "string" || !/^[\w-]{1,64}$/.test(child.id) || typeof child.name !== "string") throw half();
                    if (known[child.id]) throw half(); // the pages have shifted: something else fell out
                    known[child.id] = true;
                    read++;
                    if (child.type === "file") {
                        if (/\.(mp4|webm|mkv|mov)$/i.test(child.name)) files.push({ item: child, path: here.path });
                    } else if (child.type === "folder") {
                        if (!child.isRecycle && child.childrenCount !== 0) todo.push({ id: child.id, path: (here.path ? here.path + "/" : "") + child.name });
                    } else throw half();
                    if (++items > MOST_FILES * 2 || files.length > MOST_FILES || todo.length > MOST_FOLDERS) throw problem("This folder is too big.", true, "too-big");
                }
                if (seen) seen(name, files.length, folders);
            }
            if (count !== null && count !== read) throw half();
        }
        return { name, files };
    }

    function initFolderAnswers() {
        if (!/^https?:\/\/./.test(window.location.origin)) return; // no messages without a proper address to send them to
        const SCRIPT = "CyTube GoFile Pro";
        const SAY = ["busy", "enough", "failed", "incomplete", "locked", "no", "no-premium", "no-token", "not-a-folder", "not-allowed", "not-found", "not-yours", "slow-down", "stopped", "too-big", "too-soon", "unreachable"];
        const HOUR = 3600000, NEW_LINKS_BY_ITSELF = 50, ASK_ABOVE = 50, BY_HAND_A_DAY = 20, PART = 200, TAB = Math.random().toString(36).slice(2);
        const KEY = /^[0-9a-f]{32}$/, ID = /^[0-9a-f]{16,64}$/;
        const channel = String(window.location.pathname.split("/")[2] || "").toLowerCase();
        const spot = (key) => channel + " " + key;
        // Taken now, before the channel's own code is loaded, so that it can't slip its own versions in later.
        const apply = Reflect.apply, listen = EventTarget.prototype.addEventListener, shade = Element.prototype.attachShadow;
        // Some script managers hand a script a stand-in for "window", which the browser's own functions refuse. Then the real one is used.
        const page = (() => { const f = () => {}; try { apply(listen, window, ["cytube-gofile-try", f]); window.removeEventListener("cytube-gofile-try", f); return window; } catch (e) { return unsafeWindow; } })();
        const post = page.postMessage, contains = String.prototype.includes, cut = String.prototype.trim, part = String.prototype.slice, match = RegExp.prototype.exec, ownWindow = page.prompt;
        const locks = (() => { try { return navigator.locks && typeof navigator.locks.request === "function" ? navigator.locks : null; } catch (e) { return null; } })();
        // Has a person just pressed something on this page? Code on it can't open the box over and over by itself. A browser that can't tell says yes
        const pressed = (() => {
            try {
                const now = navigator.userActivation, is = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(now), "isActive").get;
                return () => { try { return !!apply(is, now, []); } catch (e) { return true; } };
            } catch (e) { return () => true; }
        })();

        let job = null, lately = [], late = 0;

        function send(message) {
            const text = JSON.stringify({ cytubeFolders: 1, to: "theme", ...message });
            const token = apiToken();
            if (token && apply(contains, text, [token])) { refuse(message.re, "failed"); return false; } // can't happen; if it does, not a word of it goes out
            apply(post, page, [text, window.location.origin]);
            return true;
        }
        function refuse(re, code) { send({ re, ok: false, code: SAY.includes(code) ? code : "failed" }); }

        /* ----- what may be asked. Anything that isn't exactly one of these gets no answer at all ----- */

        const key = (x) => typeof x === "string" && KEY.test(x), short = (x) => typeof x === "string" && x.length <= 300;
        const ASKS = {
            hello: [{ keys: (x) => Array.isArray(x) && x.length <= 50 && x.every(key), temporary: (x) => typeof x === "boolean" }],
            // place: where in the theme's panel the box may be shown, see seatOf. way: what the folder is for. was: why the last answer was of no use, and name: the list or folder that is about. The second form is that of earlier themes. Its address isn't used: the person gives it in the box
            connect: [{ key, way: (x) => ["new", "list", "again"].includes(x), was: (x) => ["", "already", "other"].includes(x), name: short }, { key, way: (x) => ["new", "list", "again"].includes(x), was: (x) => ["", "already", "other"].includes(x), name: short, place: key }, { key, folder: short }],
            end: [{ key }], // the theme has done what it could with the answer: the box may go
            check: [{ key, by: (x) => x === "hand" || x === "itself" }],
            stop: [{}],
            forget: [{ key }]
        };

        function question(text) {
            let q;
            if (typeof text !== "string" || text.length > 4000 || !text.startsWith('{"cytubeFolders":1,')) return null;
            try { q = JSON.parse(text); } catch (e) { return null; }
            if (q.to !== "script" || typeof q.id !== "string" || !ID.test(q.id) || typeof q.ask !== "string" || !Object.hasOwn(ASKS, q.ask)) return null;
            const names = Object.keys(q).filter((k) => !["cytubeFolders", "to", "id", "ask"].includes(k));
            return ASKS[q.ask].some((fields) => names.length === Object.keys(fields).length && names.every((k) => Object.hasOwn(fields, k) && fields[k](q[k]))) ? q : null;
        }

        function hello(q) {
            const all = connectedAll();
            send({ re: q.id, ok: true, script: SCRIPT, site: SITE, ready: !needsLogin(), box: 1, ...(eyes ? { place: 1 } : null), knows: q.keys.filter((k) => hasOwn(all, spot(k))) }); // box: this script asks for the address itself. place: it can do so in the panel
        }

        apply(listen, page, ["message", (e) => {
            if (e.origin !== window.location.origin) return; // frames of other sites, such as players
            const q = question(e.data), now = Date.now();
            if (!q) return;
            lately = lately.filter((t) => now - t < 10000 && t <= now);
            const many = lately.length >= 20;
            if (!many) lately.push(now);
            if (q.ask === "hello") {
                pageTemporary = q.temporary;
                clearTimeout(late);
                if (many) late = setTimeout(() => hello(q), Math.max(0, 10000 - (now - lately[0]))); // later, but never not at all: without an answer the theme takes this script for gone
                else hello(q);
                return;
            }
            if (q.ask === "stop") { if (job) job.halt(); return send({ re: q.id, ok: true }); }
            if (q.ask === "end") { if (job && job.key === q.key && job.ended) job.ended(null); return send({ re: q.id, ok: true }); }
            if (q.ask === "forget") { changeConnected((all) => { delete all[spot(q.key)]; }); return send({ re: q.id, ok: true }); }
            if (q.ask === "connect" && q.was && job && job.ended) return job.ended(q); // the same box goes on
            if (job || many) return refuse(q.id, "busy");
            if (q.ask === "connect" && !pressed()) return refuse(q.id, "no");
            start(q);
        }]);
        settingsSaved = () => send({ here: true });

        /* ----- one piece of work at a time, in all tabs together. A lock of the browser goes with its tab, also when that is reloaded midway ----- */

        function taken() { // by a version without the lock, or in a browser without one
            try { const t = JSON.parse(GM_getValue("GOFILE_CHECK", "null")); return !!t && t.tab !== TAB && !(t.lock && locks) && t.until > Date.now() && t.until < Date.now() + 10 * 60000; } catch (e) { return false; }
        }
        let holding = false;
        function hold(ms) { holding = ms > 0; GM_setValue("GOFILE_CHECK", JSON.stringify({ tab: TAB, until: Date.now() + ms, lock: !!locks })); }
        apply(listen, page, ["pagehide", () => { if (holding) hold(0); }]);

        async function alone(mine, run) {
            const go = async () => {
                if (taken()) throw problem("Busy.", true, "busy");
                mine.held = true;
                hold(120000);
                try { return await run(); } finally { mine.held = false; hold(0); }
            };
            if (!locks) return go();
            return locks.request("cytube-gofile-work", { ifAvailable: true }, (l) => { if (!l) throw problem("Busy.", true, "busy"); return go(); });
        }

        async function start(q) {
            let halted;
            const mine = job = {
                key: q.key, q, stop: false, box: null, now: 0, of: 0, seen: {}, held: false, ended: null,
                halts: new Promise((r, no) => { halted = no; }),
                halt(plain) { if (this.stop) return; this.stop = true; halted(problem("Stopped.", true, plain ? "no" : "stopped")); },
                tell() { if (this.held) hold(120000); send({ re: this.q.id, now: this.now, of: this.of, ...this.seen }); }, // also a sign of life. seen: only in a check, for the page; while a folder is added, this box says it
                async turn() {
                    for (let n = 0; ; n++) {
                        if (this.stop) throw problem("Stopped.", true, "stopped");
                        const wait = coolingDown();
                        if (wait) throw wait;
                        if (Number(GM_getValue("GOFILE_PRESS_UNTIL", 0)) <= Date.now()) break;
                        if (n % 15 === 0) this.tell();
                        await new Promise((r) => setTimeout(r, 1000));
                    }
                    this.tell();
                }
            };
            mine.halts.catch(() => {});
            let beat = 0;
            const alive = () => { beat = setTimeout(() => { if (job === mine && mine.box) mine.tell(); alive(); }, 20000); }; // somebody may take their time over the box
            alive();
            try {
                // What was asked of GoFile when "Stop" is pressed ends by itself. Nobody has to wait for that
                await Promise.race([q.ask === "connect" ? connect(mine) : check(q, mine), mine.halts]);
            } catch (e) {
                refuse(mine.q.id, e.code);
            } finally {
                clearTimeout(beat);
                mine.stop = true;
                if (mine.box) mine.box.close();
                job = null;
            }
        }

        // The address as somebody may copy or type it. A bare ID only if it can't be anything else, such as a token
        function idIn(typed) {
            const LONG = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
            typed = apply(cut, typed, []);
            const found = apply(match, /^(?:https?:\/\/)?(?:www\.)?gofile\.io\/d\/([\w-]{3,64})\/?(?:[?#]\S*)?$/i, [typed]);
            return found ? found[1] : apply(match, LONG, [typed]) ? typed : "";
        }

        const SHOWN = { // what the box says when it comes to nothing. The rest is "e.odd"
            "not-found": "e.notfound", "not-yours": "e.notyours", "no-premium": "e.premium", "slow-down": "e.limit", "unreachable": "e.down",
            "not-a-folder": "e.address", "locked": "e.locked", "too-big": "e.toobig", "busy": "e.busy"
        };

        const nameOf = (found) => found.name || say("noname");

        async function connect(mine) {
            const box = mine.box = ownBox(mine, mine.q.place);
            let error = "", id = "", found = null;
            for (;;) {
                const q = mine.q, was = q.was || "";
                if (was) error = say("e." + was, { name: q.name });
                box.way = q.way || "list";
                mine.key = q.key;
                q.was = "";
                if (needsLogin()) await box.login();
                if (!id) { await box.form(error); id = box.id; } // not by way of the promise: code on the page could look into those
                error = "";
                found = null;
                try {
                    if (coolingDown()) throw coolingDown();
                    await alone(mine, async () => {
                        box.work("");
                        found = await readStrict(id, mine, (name, videos, folders) => box.work(name || say("noname"), 0, 0, videos, folders));
                        if (!found.files.length) throw problem("No videos.", true, "empty");
                        const without = found.files.filter((f) => !existingLink(f.item)).length;
                        if (without > ASK_ABOVE) await box.many(nameOf(found), found.files.length);
                        box.work(nameOf(found));
                        const halt = await makeLinks(found, mine, Infinity, () => box.work(nameOf(found), mine.now, mine.of));
                        if (halt) throw problem("Not all of them.", true, halt);
                    });
                } catch (e) {
                    if (mine.stop) throw e;
                    if (e.code === "no-token") continue; // the box asks for the login, and goes on with this address by itself
                    if (e.code === "no-premium" || e.code === "not-yours") GM_setValue("GOFILE_OTHER_LOGIN", Date.now());
                    error = e.code === "empty" ? say("e.empty", { name: nameOf(found) }) : say(SHOWN[e.code] || "e.odd");
                    id = "";
                    continue;
                }
                if (mine.stop) throw problem("Stopped.", true, "stopped"); // while the last answer was on its way
                // From here on nothing can be taken back: the theme writes the list down
                changeConnected((all) => { all[spot(mine.key)] = { id, name: nameOf(found), at: Date.now() }; });
                const older = !q.way, next = older ? null : new Promise((r) => { mine.ended = r; setTimeout(() => r(null), 120000); });
                box.saving(nameOf(found));
                if (!answer(q, found, "") || older) return;
                const again = await next;
                mine.ended = null;
                if (!again) return;
                mine.q = again;
                mine.now = mine.of = 0;
                id = "";
            }
        }

        // Presses in the theme can't be told from page code that pretends to be one. So they are counted, by folder and day
        function byHand(id, add) {
            const day = new Date(Date.now()).toDateString();
            let kept = null;
            try { kept = JSON.parse(GM_getValue("GOFILE_BY_HAND", "null")); } catch (e) { /* then none */ }
            const ids = kept && kept.day === day && Array.isArray(kept.ids) ? kept.ids : [];
            let n = 0;
            for (let i = 0; i < ids.length; i++) if (ids[i] === id) n++;
            if (add) { ids[ids.length] = id; GM_setValue("GOFILE_BY_HAND", JSON.stringify(bare({ day, ids: bare(ids) }))); }
            return n;
        }

        async function check(q, mine) {
            const all = connectedAll(), one = hasOwn(all, spot(q.key)) ? all[spot(q.key)] : null;
            if (!one || typeof one.id !== "string") throw problem("Not allowed.", true, "not-allowed");
            const hand = q.by === "hand";
            const refusal = () => {
                const since = Date.now() - (Number((connectedAll()[spot(q.key)] || one).at) || 0);
                if (hand && byHand(one.id) >= BY_HAND_A_DAY) return problem("Often enough today.", true, "enough");
                if (since >= 0 && since < (hand ? 60000 : 20 * HOUR)) return problem("Too soon.", true, "too-soon");
                return coolingDown() || (hand ? null : resting());
            };
            const login = async () => { // somebody has pressed "Check now" and isn't logged in: this is the moment to ask
                if (!hand || !pressed()) throw problem("No token.", true, "no-token");
                mine.box = ownBox(mine);
                await mine.box.login();
                mine.box.close();
                mine.box = null;
            };
            const asked = needsLogin();
            if (asked && !refusal()) await login(); // nobody logs in for a check that wouldn't be made
            await alone(mine, async () => {
                const wait = refusal();
                if (wait) throw wait;
                if (hand) byHand(one.id, true);
                changeConnected((now) => { if (now[spot(q.key)]) now[spot(q.key)].at = Date.now(); });
                const seen = (name, found, dirs) => { mine.seen = { found, dirs }; mine.tell(); };
                let found;
                try { found = await readStrict(one.id, mine, seen); } catch (e) {
                    if (e.code !== "no-token" || asked) throw e;
                    await login();
                    found = await readStrict(one.id, mine, seen);
                }
                answer(q, found, await makeLinks(found, mine, hand ? Infinity : NEW_LINKS_BY_ITSELF));
            });
        }

        // The folder is read completely at this point. Links that can't be made now are left empty, and what comes back says why
        async function makeLinks(found, mine, most, step) {
            const byName = (a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: "base" }) || a.item.name.localeCompare(b.item.name, undefined, { numeric: true, sensitivity: "base" });
            const need = found.files.sort(byName).filter((f) => !existingLink(f.item));
            let made = 0, failed = 0;
            mine.now = 0;
            mine.of = Math.min(need.length, most);
            for (const f of need) {
                if (made + failed >= most) return "later";
                if (step) step();
                try { await createLink(f.item, mine); mine.now = ++made; } catch (e) {
                    if (e.final || ++failed >= 3) return SAY.includes(e.code) ? e.code : "failed";
                }
            }
            return "";
        }

        function answer(q, found, halt) {
            const files = found.files.map((f) => {
                const link = existingLink(f.item);
                return { id: f.item.id, name: f.item.name.slice(0, 300), path: f.path.slice(0, 300), link: /^https:\/\//.test(link) ? link : "" };
            });
            const parts = Math.max(1, Math.ceil(files.length / PART));
            for (let i = 0; i < parts; i++) {
                if (!send({ re: q.id, ok: true, name: found.name.slice(0, 200), total: files.length, part: i + 1, parts, halt, files: files.slice(i * PART, (i + 1) * PART) })) return false;
            }
            return true;
        }

        /* ----- the field for the address: a tiny page of its own, in a frame that is sealed off.

           In a field of the channel page, even in a closed box, code on that page can have the text chosen and read it, search for it, and write into it. In a frame with
           "sandbox" and without "allow-same-origin" the browser treats the field as another site: no code of the page gets at it, and what is typed there makes no event here.
           The frame stands in a closed box of its own, inside the script's box, so the page doesn't find it among its frames either.

           How the text gets out: this script makes a pair of ports (MessageChannel) and hands one of them to the frame when it has loaded. From then on the two talk through
           that pair. Such a message isn't an event of any window, so nobody can listen in, and whoever doesn't hold the port can't pretend to be the frame. The frame takes the
           first port it is given and no other, and it never sends anything to the page's window: that would hand the page a way to it. There is no address of a sender to check:
           a sealed frame has none ("null"). Holding the port is the proof.

           Everything that touches the frame or a port is done with the browser's own functions, taken now, and without a list that the page could look into. ----- */

        const tools = (() => {
            try {
                const get = (what, name) => Object.getOwnPropertyDescriptor(what.prototype, name).get;
                const all = {
                    Pair: MessageChannel, one: get(MessageChannel, "port1"), two: get(MessageChannel, "port2"), say: MessagePort.prototype.postMessage, begin: MessagePort.prototype.start, end: MessagePort.prototype.close,
                    data: get(MessageEvent, "data"), inner: get(HTMLIFrameElement, "contentWindow"), make: Document.prototype.createElement, put: Node.prototype.appendChild, note: Element.prototype.setAttribute, focus: HTMLElement.prototype.focus,
                    key: get(KeyboardEvent, "key"), ctrl: get(KeyboardEvent, "ctrlKey"), alt: get(KeyboardEvent, "altKey"), meta: get(KeyboardEvent, "metaKey"), writing: get(KeyboardEvent, "isComposing"), clip: get(ClipboardEvent, "clipboardData"), words: get(InputEvent, "data"), how: get(InputEvent, "inputType"), read: DataTransfer.prototype.getData
                };
                return Object.values(all).every((f) => typeof f === "function") ? all : null;
            } catch (e) { return null; }
        })();
        const EACH = Symbol.iterator, only = (x) => ({ __proto__: null, [EACH]: () => { let n = 0; return { __proto__: null, next: () => n++ ? { __proto__: null, done: true, value: undefined } : { __proto__: null, done: false, value: x } }; } }); // a list of one that answers for itself

        // What runs in the frame. Nothing of the page is in there, so there it may be written as usual
        const FIELD_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline'"><meta name="color-scheme" content="light"><style>html,body{height:100%;margin:0;overflow:hidden;background:transparent}input{box-sizing:border-box;display:block;width:100%;height:100%;margin:0;padding:0;border:0;border-radius:0;background:transparent;outline:0}</style></head><body><input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="2000"><script>(() => {
            const field = document.querySelector("input"), apply = Reflect.apply, cut = String.prototype.trim, match = RegExp.prototype.exec, idIn = ${idIn};
            let port = null, written = false; // written: by hand, since the last time it was asked for
            const tell = (m) => { if (port) port.postMessage(JSON.stringify(m)); };
            const text = () => tell({ t: "text", text: field.value, from: field.selectionStart, to: field.selectionEnd, id: idIn(field.value) });
            const hear = {
                look(m) { field.style.color = m.ink; field.style.font = m.size + " system-ui,sans-serif"; field.style.padding = "0 " + m.pad; field.placeholder = m.hint; field.setAttribute("aria-label", m.label); field.setAttribute("aria-description", m.help); },
                put(m) { const early = field.value; field.value = m.text; field.setSelectionRange(m.from, m.to); hear.add({ add: m.add + early }); }, // early: written while this was on its way
                add(m) { if (m.add) field.setRangeText(m.add, field.selectionStart, field.selectionEnd, "end"); text(); },
                focus(m, n = 0) { // word of it may come before the focus itself: until then the browser ignores this
                    field.focus();
                    if (document.activeElement !== field) { if (n < 40) setTimeout(() => hear.focus(m, n + 1), 10); return; }
                    if (m.all && !written) field.select();
                    if (document.hasFocus()) tell({ t: "in" }); // it may have had it before anybody could be told
                },
                ask() { written = false; text(); tell({ t: "done" }); }
            };
            addEventListener("message", (e) => {
                if (port || e.source !== parent || !e.ports[0]) return;
                port = e.ports[0];
                port.onmessage = (x) => { const m = JSON.parse(x.data); if (Object.hasOwn(hear, m.t)) hear[m.t](m); };
                tell({ t: "here" });
            });
            addEventListener("focus", () => { field.focus(); tell({ t: "in" }); }); // no letter waits for word from outside
            addEventListener("blur", () => tell({ t: "out" }));
            addEventListener("paste", (e) => { if (document.activeElement === field) return; e.preventDefault(); field.focus(); written = true; hear.add({ add: e.clipboardData.getData("text") }); });
            field.oninput = () => { written = true; text(); };
            if (document.hasFocus()) field.focus(); // the box has moved while the frame had the keyboard: then the browser doesn't say "focus" again
            document.onselectionchange = text;
            field.onfocus = () => tell({ t: "in" });
            field.onblur = () => tell({ t: "out" });
            addEventListener("keydown", (e) => {
                if (!e.isTrusted || e.isComposing) return;
                if (document.activeElement !== field) field.focus(); // the letter that is on its way goes in there, too
                if (e.key === "Tab") tell({ t: "tab", back: e.shiftKey });
                if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); text(); tell({ t: e.key === "Enter" ? "go" : "leave" }); }
            });
        })()<\/script></body></html>`;

        const tick = (() => { try { const p = performance, now = p.now; return typeof now === "function" ? () => apply(now, p, []) : Date.now; } catch (e) { return Date.now; } })();

        const FIELD_MS = 5000; // so long the frame may take until it answers. After that it counts as refused, and the browser's own window asks for the address

        function seal(hear) { // hear: is told what happens in the field, never what is in it
            const holder = document.createElement("span"); // stands for the field in the box. Code that gets hold of it still doesn't get to the frame
            if (!tools) return { ok: false, holder, frame: null, isReady: () => false, moved() {}, look() {}, focus: () => false, add() {}, ask() {}, some: () => false, take: () => "", close() {} };
            const room = apply(shade, holder, [{ mode: "closed" }]), frame = apply(tools.make, document, ["iframe"]);
            let port = null, next = null, ready = false, looks = "", asked = null, shut = false, timer = 0;
            let text = "", from = 0, to = 0, id = "", more = "", owed = ""; // more: typed while the frame was loading. owed: given to the frame, which hasn't shown that it has it
            const due = () => { clearTimeout(timer); timer = setTimeout(() => { if (!shut && (!ready || asked)) hear("late"); }, FIELD_MS); }; // it hasn't loaded, or hasn't answered
            const tell = (m) => { if (port) apply(tools.say, port, [JSON.stringify(m)]); };
            const heard = (by, raw) => {
                if (by !== port && by !== next) return;
                const m = JSON.parse(raw);
                if (m.t === "here") {
                    if (by !== next) return;
                    if (port) apply(tools.end, port, []);
                    port = next;
                    next = null;
                    ready = true;
                    open(true);
                    looks = "";
                    tell({ __proto__: null, t: "put", text, from, to, add: more });
                    owed = more;
                    more = "";
                    if (asked) { tell({ __proto__: null, t: "ask" }); due(); } // "Add folder" was pressed while it was loading
                } else if (m.t === "text") { text = m.text; from = m.from; to = m.to; id = m.id; owed = ""; return; }
                else if (m.t === "done") { const f = asked; asked = null; if (f) f(id); return; }
                hear(m.t, m.back === true);
            };
            apply(tools.note, frame, ["sandbox", "allow-scripts"]);
            apply(tools.note, frame, ["title", say("box.label")]);
            const open = (yes) => apply(tools.note, frame, ["style", "all:initial;display:block;width:100%;height:100%;border:0;background:transparent;color-scheme:light;" + (yes ? "" : "pointer-events:none;")]); // until it answers, a press doesn't get into it: what is typed there would be lost. The scheme is the same as in the frame, or the browser puts white behind it
            open(false);
            apply(tools.note, frame, ["srcdoc", FIELD_PAGE]);
            apply(listen, frame, ["load", () => { // also when the box has moved: a frame starts anew then, and gets back what was typed
                const inside = apply(tools.inner, frame, []);
                if (!inside) return;
                const pair = new tools.Pair(), mine = apply(tools.one, pair, []);
                ready = false;
                open(false);
                next = mine;
                apply(listen, mine, ["message", (e) => heard(mine, apply(tools.data, e, []))]);
                apply(tools.begin, mine, []);
                inside.postMessage("", "*", only(apply(tools.two, pair, []))); // a sealed frame has no address that could be named here. This is the frame's own window, and nobody else can have put another page into it
            }]);
            apply(tools.put, room, [frame]);
            due();
            return {
                ok: true, holder, frame, isReady: () => ready,
                moved() { if (shut) return; ready = false; open(false); asked = null; more = owed + more; owed = ""; due(); },
                look(ink, size, pad) { const now = ink + size + pad; if (!ready || now === looks) return; looks = now; tell({ __proto__: null, t: "look", ink, size, pad, hint: SITE_ADDRESS + "d/\u2026", label: say("box.label"), help: say("box.help") }); },
                focus(all) { if (!ready) return false; apply(tools.focus, frame, [{ preventScroll: true }]); tell({ __proto__: null, t: "focus", all: !!all }); return true; },
                add(words) { if (!ready) { more += words; return; } owed += words; tell({ __proto__: null, t: "add", add: words }); },
                ask(f) { if (shut) return; asked = f; if (ready) { tell({ __proto__: null, t: "ask" }); due(); } }, // f gets the folder's ID, or "" if that is no address of a folder
                some: () => !!(text || owed || more),
                take: () => apply(part, text, [0, from]) + owed + more + apply(part, text, [to]), // all that was typed so far, as the frame would have it
                close() { shut = true; ready = false; asked = null; clearTimeout(timer); if (port) apply(tools.end, port, []); port = next = null; text = id = more = owed = ""; }
            };
        }

        /* ----- this script's own box. Closed, and either in a place that the theme keeps for it in its panel, or in front of everything, also of a full screen.

           In front, nothing on the page can lie over it. In the panel something could: the box stands among the page's own things, and code on the page can cover it, fade it,
           move it or take the focus away. The box can't prevent that, so it looks. Before a press counts, everything has to be as it should. If it isn't, that press does nothing, and
           the same box comes to the front, with what was typed in it.

           And what is typed is the box's from the moment that it takes the focus until the person goes elsewhere: by a press on something outside it, or with Tab past its end.
           How long ago somebody pressed something says nothing. If the focus goes in any other way, or a press lands where the box is and something else gets it, the box comes to
           the front, and a key that was on its way to the page goes no further. ----- */

        const eyes = (() => { // the browser's own functions, taken now. null: something is missing, and the panel isn't used at all
            try {
                const own = (what, name) => Object.getOwnPropertyDescriptor(what.prototype, name).get;
                const at = Document.prototype.elementFromPoint, size = Element.prototype.getBoundingClientRect, style = page.getComputedStyle, value = CSSStyleDeclaration.prototype.getPropertyValue;
                const parent = own(Node, "parentNode"), connected = own(Node, "isConnected"), active = own(Document, "activeElement"), focused = Document.prototype.hasFocus;
                const target = own(Event, "target"), to = own(FocusEvent, "relatedTarget"), x = own(MouseEvent, "clientX"), y = own(MouseEvent, "clientY"), control = own(HTMLLabelElement, "control");
                const stop = Event.prototype.stopImmediatePropagation, prevent = Event.prototype.preventDefault;
                let watch = null; // the browser itself says that nothing lies over the box. Not every browser can
                try {
                    const Watch = page.IntersectionObserver, isSeen = own(page.IntersectionObserverEntry, "isVisible"), target = own(page.IntersectionObserverEntry, "target"), on = Watch.prototype.observe, off = Watch.prototype.disconnect;
                    if (isSeen) watch = (things, tell) => {
                        const w = new Watch((all) => { for (let i = 0; i < all.length; i++) tell(apply(target, all[i], []), apply(isSeen, all[i], [])); }, { threshold: [0, .5, 1], trackVisibility: true, delay: 100 });
                        for (let i = 0; i < things.length; i++) apply(on, w, [things[i]]);
                        return () => apply(off, w, []);
                    };
                } catch (e) { /* then without */ }
                if (![at, size, style, value, parent, connected, active, focused, target, to, x, y, control, stop, prevent].every((f) => typeof f === "function")) return null;
                return {
                    watch, css: (e, name) => String(apply(value, apply(style, page, [e]), [name])), rect: (e) => apply(size, e, []), top: (x, y) => apply(at, document, [x, y]),
                    parent: (e) => apply(parent, e, []), there: (e) => apply(connected, e, []), active: () => apply(active, document, []),
                    focused: () => apply(focused, document, []), target: (e) => apply(target, e, []), to: (e) => apply(to, e, []), at: (e) => [apply(x, e, []), apply(y, e, [])],
                    control: (e) => { try { return apply(control, e, []); } catch (no) { return null; } }, stop: (e) => apply(stop, e, []), prevent: (e) => apply(prevent, e, [])
                };
            } catch (e) { return null; }
        })();

        function seatOf(place) { // null: there is none, or it is taken. Then the box comes to the front
            const e = place && eyes ? document.getElementById("ll-addon-" + place) : null;
            return e && !e.firstChild ? e : null;
        }
        // The words have to stand out from what is behind them, whatever colours the page hands over: 3 to 1 at least
        function colour(text) {
            const m = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(text);
            return m ? [m[1] / 255, m[2] / 255, m[3] / 255, m[4] === undefined ? 1 : Number(m[4])] : null;
        }
        const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
        const light = (c) => { const [r, g, b] = c.map((x) => x <= .04045 ? x / 12.92 : Math.pow((x + .055) / 1.055, 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
        function standsOut(e, back) {
            const own = colour(eyes.css(e, "background-color")), ink = colour(eyes.css(e, "color"));
            if (!own || !ink || !back) return false;
            const behind = over(own, back), a = light(over(ink, behind)), b = light(behind);
            return (Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 3;
        }
        let boxHost = null, boxKey = null, boxEar = null; // of the box that is open. boxEar hears of presses, of the focus, and of keys that go elsewhere
        // At the window, and before any other code: further down, code on the page could keep these from the box
        if (eyes) for (const type of ["pointerdown", "mousedown", "click", "focusout", "focusin"]) apply(listen, page, [type, (e) => { if (boxHost && e.isTrusted) boxEar[type === "focusout" ? "left" : type === "focusin" ? "came" : "press"](e, type); }, true]);
        // Keys and what is pasted would pass every other piece of code on the page on their way to the box. They stop here, before any of it: this script was first.
        // So does what is written with an input method or a dead key (composition..., and textInput, the old name for text that arrives), and text that is dragged out. They are only kept from the page: what the browser does with them goes on
        for (const type of ["keydown", "keypress", "keyup", "beforeinput", "input", "textInput", "compositionstart", "compositionupdate", "compositionend", "paste", "copy", "cut", "beforepaste", "beforecopy", "beforecut", "dragstart", "drop"]) {
            apply(listen, page, [type, (e) => {
                if (!boxHost) return;
                if ((eyes ? eyes.target(e) : e.target) !== boxHost) { if (eyes && e.isTrusted) boxEar.astray(e, type); return; }
                if (eyes) eyes.stop(e); else e.stopImmediatePropagation();
                if (eyes && e.isTrusted && type === "keydown") boxEar.tab(e);
                if (eyes && e.isTrusted && boxEar.early(e, type)) return;
                if (type === "keydown" && e.isTrusted && tools && !apply(tools.writing, e, []) && apply(tools.key, e, []) === "Escape") boxKey(e);
            }, true]);
        }

        // What a key, a paste, or text without a key (from the list of emoji, say) would have written
        const wrote = (e, type) => {
            if (!tools) return "";
            if (type === "paste") { const c = apply(tools.clip, e, []); return c ? apply(tools.read, c, ["text"]) : ""; }
            if (type === "beforeinput") return apply(tools.how, e, []) === "insertText" ? apply(tools.words, e, []) || "" : "";
            const key = type === "keydown" ? apply(tools.key, e, []) : "";
            return key.length === 1 && !apply(tools.ctrl, e, []) && !apply(tools.alt, e, []) && !apply(tools.meta, e, []) ? key : "";
        };

        function ownBox(mine, place) {
            let seat = tools ? seatOf(place) : null; // null from the moment that the box is in front
            const host = document.createElement("div"), root = apply(shade, host, [{ mode: "closed" }]);
            const make = (tag, text) => { const e = document.createElement(tag); if (text) e.textContent = text; return e; };
            const dialog = make("dialog"), title = make("h2"), text = make("p"), label = make("label", say("box.label")), help = make("p", say("box.help"));
            const sealed = seal((what, back) => told(what, back)), field = sealed.holder;
            const wrong = make("p"), track = make("div"), fill = make("i"), doing = make("p"), row = make("div"), yes = make("button"), no = make("button"), brand = make("span", SCRIPT);
            function dress() {
                const thumb = (() => { try { return matchMedia("(pointer: coarse)").matches || page.innerWidth < 600; } catch (e) { return false; } })();
                const pill = "box-sizing:border-box;min-height:42px;padding:0 18px;border:0;border-radius:21px;color:#fff;font:600 14px/1.2 system-ui,sans-serif;cursor:pointer;";
                const small = `box-sizing:border-box;min-height:${thumb ? "2.75rem" : "1.875rem"};padding:0 .8rem;border:0;border-radius:1.25rem;font:600 .8125rem/1.2 system-ui,sans-serif;cursor:pointer;`;
                const soft = seat ? "margin:0 0 .5rem;color:var(--addon-soft,rgba(255,255,255,.76));font-size:.8125rem;" : "margin:0 0 14px;color:rgba(255,255,255,.72);";
                const looks = seat ? [ // in the panel. The colours are the theme's, as long as they can be read
                    [dialog, "position:static;box-sizing:border-box;display:block;width:auto;max-width:none;height:auto;max-height:none;margin:0;padding:.625rem .875rem .75rem;border:0;border-radius:var(--addon-round,1rem);background:var(--addon-back,#232325);color:var(--addon-ink,#f5f5f7);font:.875rem/1.45 system-ui,sans-serif;text-align:left;overflow-wrap:anywhere;outline:0;"],
                    [title, "margin:0 0 .25rem;font:600 .9375rem/1.35 system-ui,sans-serif;"], [text, soft],
                    [label, "display:block;margin:0 0 .25rem;font-weight:600;font-size:.8125rem;"],
                    [field, `box-sizing:border-box;display:block;width:100%;height:${thumb ? "2.75rem" : "2.25rem"};margin:0;padding:0;text-indent:.75rem;border:0;border-radius:.625rem;background:var(--addon-field,rgba(0,0,0,.35));color:inherit;font:${thumb ? "16px" : ".875rem"} system-ui,sans-serif;outline:1px solid var(--addon-line,rgba(255,255,255,.42));`],
                    [help, "margin:.25rem 0 .5rem;color:var(--addon-soft,rgba(255,255,255,.76));font-size:.75rem;"], [wrong, "margin:.25rem 0 .5rem;color:#ffb4a8;font-size:.8125rem;"],
                    [track, "height:.25rem;margin:.375rem 0 .5rem;border-radius:.125rem;background:var(--addon-button,rgba(255,255,255,.14));overflow:hidden;"], [fill, "display:block;width:0;height:100%;border-radius:.125rem;background:var(--addon-ink,rgba(255,255,255,.75));"], [doing, soft],
                    [row, "display:flex;flex-wrap:wrap;align-items:center;gap:.375rem;"], [yes, small + "background:var(--addon-main,rgba(255,255,255,.24));color:var(--addon-main-ink,#fff);"], [no, small + "background:var(--addon-button,rgba(255,255,255,.1));color:var(--addon-ink,#fff);"],
                    [brand, "margin-left:auto;color:var(--addon-soft,rgba(255,255,255,.76));font-size:.75rem;"]
                ] : [
                    [dialog, "box-sizing:border-box;width:min(460px,calc(100vw - 24px));max-width:none;max-height:calc(100vh - 24px);overflow:auto;padding:clamp(16px,5vw,24px);border:0;border-radius:20px;background:#232325;color:rgba(255,255,255,.92);font:14.5px/1.45 system-ui,sans-serif;text-align:left;overflow-wrap:anywhere;box-shadow:0 24px 70px rgba(0,0,0,.6);outline:0;"],
                    [title, "margin:0 0 8px;color:#fff;font:700 21px/1.2 system-ui,sans-serif;"], [text, soft],
                    [label, "display:block;margin:0 0 6px;font-weight:600;font-size:13px;"],
                    [field, "box-sizing:border-box;display:block;width:100%;height:44px;margin:0;padding:0;text-indent:14px;border:0;border-radius:12px;background:rgba(0,0,0,.35);color:#fff;font:16px system-ui,sans-serif;outline:2px solid rgba(255,255,255,.42);"], // 16 px: with less, a phone zooms in
                    [help, "margin:8px 0 16px;color:rgba(255,255,255,.6);font-size:12.5px;"], [wrong, "margin:0 0 14px;color:#ffb4a8;"],
                    [track, "height:6px;margin:4px 0 10px;border-radius:3px;background:rgba(255,255,255,.14);overflow:hidden;"], [fill, "display:block;width:0;height:100%;border-radius:3px;background:rgba(255,255,255,.75);"], [doing, soft],
                    [row, "display:flex;flex-wrap:wrap;align-items:center;gap:8px;"], [yes, pill + "background:rgba(255,255,255,.24);"], [no, pill + "background:rgba(255,255,255,.1);"],
                    [brand, "margin-left:auto;color:rgba(255,255,255,.6);font-size:12px;"]
                ];
                for (const [e, look] of looks) e.style.cssText = look;
                host.style.cssText = seat ? "all:initial!important;display:block!important;" : ""; // the page's own rules for a "div" don't reach the box
            }
            dress();
            const looks = () => { if (eyes) sealed.look(eyes.css(field, "color"), eyes.css(field, "font-size"), eyes.css(field, "text-indent")); else sealed.look("#fff", "16px", "14px"); }; // the frame can't see the colours around it
            apply(listen, label, ["click", () => focus(field, true)]);
            apply(listen, field, ["click", () => { if (!sealed.isReady()) focus(spot(), true); }]);
            yes.type = no.type = "button";
            dialog.setAttribute("aria-label", say("box.title"));
            dialog.tabIndex = -1;
            wrong.setAttribute("role", "alert");
            const heard = make("span"); heard.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;"; // what is read aloud: "doing", but not every second
            heard.setAttribute("role", "status");
            doing.setAttribute("aria-hidden", "true");
            const calm = (() => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } })();
            let along = null, heardAt = 0, heardHead = "";
            track.append(fill);
            row.append(yes, no, brand);
            dialog.append(title, text, label, field, help, wrong, track, doing, heard, row);
            root.append(dialog);

            const me = { way: "new", over: false, plain: true, id: "" }; // plain: nothing has been begun, so leaving it needs no word
            let answered = null, shown = null; // what "yes" does now, and what is on the screen
            let mineNow = false, away = null, tabbing = false, eaten = false, want = null, inField = false, asking = false, waiting = false, own = !sealed.ok, typed = "", askOwn = null; // asking: the box wants the address. waiting: "Add folder" was pressed, and the frame hasn't answered yet. own: there is no sealed field here, so "Add folder" opens the browser's own window, with what was typed until then (typed). inField: the sealed frame says that it has the keyboard. want: the field gets the focus as soon as it has loaded. mineNow: what is typed is for the box. away: what somebody presses just now, outside it. tabbing: Tab is going past the end of the box. eaten: that press has brought the box to the front, and does nothing else
            // In the panel the person may be writing in the chat meanwhile: then the box doesn't take the focus
            const here = () => !seat || eyes.active() === host;
            const spot = () => own ? dialog : field, keep = (words) => { if (own) typed += words; else sealed.add(words); };
            const asksNow = () => !me.over && asking; // there is something to type
            const focus = (e, always, all) => {
                if (!always && !here()) return;
                mineNow = !!eyes;
                away = null;
                want = e === field && !sealed.focus(all) ? { all } : null;
                if (want) dialog.focus({ preventScroll: true }); // what is typed until then is kept for the field, see "early"
                else if (e !== field) e.focus({ preventScroll: true });
                else if (eyes) setTimeout(() => guard(true), 300); // it has to say so itself
                if (seat && asksNow() && eyes.active() !== host) lift(); // the page took it away at once
            };
            // On the screen are the title and exactly these
            function show(head, what) {
                shown = [head, what];
                asking = !!what.field;
                if (seat && !eyes.there(host)) lift(); // the page has taken the place away
                title.textContent = head;
                for (const [e, v] of [[text, what.text], [wrong, what.wrong], [doing, what.doing], [yes, what.yes], [no, what.no]]) { e.textContent = v || ""; e.style.display = v ? "" : "none"; }
                help.textContent = say(own ? "box.nofield" : "box.help");
                for (const e of [label, field, help]) e.style.display = what.field && (!own || e === help) && !(e === help && seat && what.wrong) ? (e === help ? "" : "block") : "none";
                const moves = what.part === null; // busy, and nobody knows how long
                track.style.display = what.part === undefined || moves && calm ? "none" : "";
                fill.style.width = moves ? "30%" : 100 * (what.part || 0) + "%";
                if (moves && !along && !calm && fill.animate) along = fill.animate([{ transform: "translateX(-100%)" }, { transform: "translateX(334%)" }], { duration: 1600, iterations: Infinity, easing: "ease-in-out" });
                if (!moves && along) { along.cancel(); along = null; }
                if (!what.doing || !what.calmly || head !== heardHead || Date.now() - heardAt >= 10000) { heard.textContent = what.doing || (what.aloud && !here() ? head + ". " + what.text : ""); heardAt = Date.now(); heardHead = head; }
                yes.disabled = false;
                answered = what.go || null;
            }
            const press = (e) => { if (seat && e.isTrusted && !yes.disabled && !clear()) return lift(); if (e.isTrusted && !yes.disabled && answered) answered(); };
            apply(listen, yes, ["click", press]);
            apply(listen, no, ["click", (e) => { if (e.isTrusted) mine.halt(me.plain); }]);
            // Is this point in the box, as far as it is in sight? Not the outermost edge: its corners are round
            const within = (e) => { const [x, y] = eyes.at(e), a = eyes.rect(dialog), b = eyes.rect(seat); return x > Math.max(a.left, b.left) + 5 && x < Math.min(a.right, b.right) - 5 && y > Math.max(a.top, b.top) + 5 && y < Math.min(a.bottom, b.bottom) - 5; };
            // The focus goes there by itself after a press on "pressed": it is that, something around it, or what a label is for
            const leadsTo = (pressed, to) => { for (let e = pressed; e; e = eyes.parent(e)) if (e === to || eyes.control(e) === to) return true; return false; };
            // What happens in the frame is heard here a moment later. So a focus that has gone elsewhere is looked at twice. A key in between doesn't get through either way, see "astray"
            const lost = () => mineNow && asksNow() && eyes.focused() && eyes.active() !== host;
            const look = () => { if (!seat || me.over) return; if (!eyes.there(host)) return lift(); looks(); if (lost()) setTimeout(() => { if (seat && !me.over && lost()) lift(); }, 60); };
            let tabbedAt = -1000, leftAt = -1000; // tabbedAt: Tab in the field. The page hears of the new place a moment after the frame. leftAt: when the person has gone elsewhere: word from the frame that is older than that arrives after it
            const left = () => { mineNow = tabbing = false; leftAt = tick(); };
            // A frame that the page makes can take the keyboard, too, and the browser goes on saying that the box has it. Only the sealed frame knows better: then the field takes it back at once, and the box comes to the front
            const robbed = () => mineNow && asksNow() && !inField && !want && root.activeElement === field && eyes.focused();
            const guard = (slow) => { if (!eyes || !robbed()) return; sealed.focus(); setTimeout(() => { if (mineNow && asksNow() && eyes.focused() && (!slow || robbed())) lift(); }, slow ? 1000 : 60); }; // slow: the frame hasn't said anything yet. On a busy computer that takes a while, and is no reason to move the box. // when another window has the keyboard, the page hasn't got it by then
            // The frame doesn't answer: the browser refuses it, say. An ordinary field on the page would be open to the page's code, so there is none. The window doesn't open by itself: somebody may be writing in the chat
            const without = () => {
                if (own) return;
                const at = root.activeElement, asks = asksNow(), pressed = waiting;
                typed = sealed.take();
                own = true;
                want = null;
                inField = waiting = false;
                sealed.close();
                if (!asks) return;
                show(...shown);
                heard.textContent = say("box.nofield");
                if (here() && (at === field || at === dialog)) focus(dialog, true);
                if (pressed) askOwn();
            };
            const told = (what, back) => { // from the frame
                if (me.over) return;
                if (what === "late") return without();
                if (what === "tab" || what === "go") eaten = false; // whatever is pressed from now on is something new
                if (what === "here") { looks(); if (want && asksNow() && here()) focus(field, true, want.all); want = null; }
                else if (what === "in") { inField = true; if (eyes && eyes.active() !== host && tick() - leftAt < 250) return; mineNow = !!eyes; away = null; tabbing = false; look(); }
                else if (what === "out") { inField = false; if (tick() - tabbedAt < 250) setTimeout(() => guard(), 60); else guard(); look(); }
                else if (what === "tab") { tabbedAt = tick(); tabbing = back; if (back && seat && eyes.active() !== host) left(); } // forwards it goes to the buttons of the box
                else if (what === "go") { if (asksNow()) press({ isTrusted: true }); }
                else if (what === "leave" && no.style.display !== "none") mine.halt(me.plain);
            };
            // The focus is somewhere else on the page now. By the person?
            const gone = (to) => { if (tabbing || away && leadsTo(away.on, to)) left(); else look(); };
            const ear = {
                press(e, type) {
                    if (me.over) return;
                    if (type === "pointerdown") eaten = false;
                    if (eaten) { eyes.prevent(e); return eyes.stop(e); }
                    const on = eyes.target(e);
                    tabbing = false;
                    if (on === host) { if (type !== "click") { mineNow = true; away = null; } return; }
                    if (!seat) return;
                    // Something else lies where the box is, or the box isn't where or how it was while somebody types in it
                    if (type !== "click" && (yes.style.display !== "none" && within(e) || mineNow && asksNow() && !clear())) { eaten = true; eyes.prevent(e); eyes.stop(e); return lift(); }
                    if (type === "pointerdown") return;
                    const now = away = { on, click: type === "click" }; // the browser moves the focus right after this, before anything else happens
                    setTimeout(() => {
                        if (away !== now) return;
                        away = null;
                        const at = eyes.active(); // a press on nothing: that makes no event when the focus was in the frame
                        if (mineNow && !now.click && at !== host && (!at || at === document.body || leadsTo(on, at))) left();
                    }, 0);
                },
                came(e) {
                    const to = eyes.target(e);
                    if (to === host) { mineNow = true; away = null; tabbing = false; } else if (seat && !me.over && mineNow) gone(to);
                },
                early(e, type) { // the frame is still loading, or is only just getting the focus, and somebody types already
                    if (!asksNow() || !((want || own) && root.activeElement === dialog || root.activeElement === field)) return false;
                    if (type === "keydown" && tools && apply(tools.key, e, []) === "Enter" && (own ? typed : sealed.some())) { eyes.prevent(e); press({ isTrusted: true }); return true; }
                    const words = wrote(e, type);
                    if (!words) return false;
                    eyes.prevent(e);
                    keep(words);
                    return true;
                },
                left(e) {
                    if (!seat || me.over || !mineNow || eyes.target(e) !== host) return;
                    const to = eyes.to(e);
                    if (tabbing || away && (to ? leadsTo(away.on, to) : !away.click)) return left();
                    setTimeout(look, 0); // to nothing: it may be another window
                },
                tab(e) {
                    eaten = false; // a button pressed from the keyboard is a "click" too
                    if (e.key !== "Tab") { tabbing = false; return; }
                    const all = [field, yes, no].filter((x) => x.style.display !== "none" && !x.disabled), at = all.indexOf(root.activeElement);
                    tabbing = e.shiftKey ? at <= 0 : at === all.length - 1;
                },
                astray(e, type) { // a key, or what is pasted, and it doesn't go to the box
                    if (type === "drop") { if (seat && asksNow() && within(e)) { eyes.prevent(e); eyes.stop(e); lift(); } return; }
                    if (!["keydown", "keypress", "beforeinput", "input", "textInput", "compositionstart", "compositionupdate", "compositionend", "paste"].includes(type) || !mineNow || !asksNow() || !seat && !eyes.there(host)) return;
                    eyes.stop(e);
                    const words = wrote(e, type);
                    if (seat) lift(); else focus(spot(), true);
                    if (words) keep(words);
                    if (words || type !== "keydown" && !type.startsWith("composition") || eyes.active() !== host) eyes.prevent(e);
                }
            };
            apply(listen, dialog, ["cancel", (e) => { e.preventDefault(); if (e.isTrusted && no.style.display !== "none") mine.halt(me.plain); }]);
            boxKey = (e) => {
                if (seat && no.style.display !== "none") { e.preventDefault(); mine.halt(me.plain); } // Escape. In front, the browser says so itself: "cancel". From the field, the frame tells it
            };

            /* Is the box as it was drawn? Only for the panel: in front of everything it always is */
            let unwatch = null, watched = 0, fieldSeen = false;
            const visible = new Map();
            function clear() {
                if (!seat) return true;
                try {
                    if (!eyes.there(host)) return false;
                    const back = colour(eyes.css(dialog, "background-color")), r = eyes.rect(yes);
                    if (!back || back[3] < 1 || r.width < 30 || r.height < 18) return false;
                    const things = [dialog, title, text, label, field, help, wrong, yes, no].filter((e) => e.style.display !== "none");
                    if (!things.every((e) => standsOut(e, back))) return false;
                    for (let e = host; e && e.nodeType === 1; e = eyes.parent(e)) {
                        if (Number(eyes.css(e, "opacity")) < 1 || eyes.css(e, "visibility") !== "visible" || eyes.css(e, "transform") !== "none" || ["filter", "translate", "scale", "rotate", "clip-path", "mask-image"].some((x) => !["none", ""].includes(eyes.css(e, x))) || !["normal", ""].includes(eyes.css(e, "mix-blend-mode"))) return false;
                    }
                    const words = [yes].concat(field.style.display === "none" ? [title, text].filter((e) => e.style.display !== "none") : [field]); // what the press is about
                    for (const e of words) {
                        const q = eyes.rect(e);
                        for (const x of [.03, .5, .97]) for (const y of [.15, .5, .85]) if (eyes.top(q.left + q.width * x, q.top + q.height * y) !== host) return false;
                    }
                    return !unwatch || words.every((e) => e === field ? fieldSeen : visible.get(e) === true); // not a word from the browser yet is not a yes
                } catch (e) { return false; }
            }
            function sit() { // false: this is no place for it
                seat.append(host);
                dialog.setAttribute("open", "");
                const r = eyes.rect(dialog), back = colour(eyes.css(dialog, "background-color"));
                if (r.width < 200 || r.height < 60) return false;
                if (eyes.rect(seat).height < r.height - 1) return false; // it would be cut off, the button first
                // Colours that can't be read aren't used
                if (!back || back[3] < 1 || ![dialog, text, help, field, yes, no].every((e) => standsOut(e, back))) for (const name of ["ink", "soft", "back", "field", "line", "main", "main-ink", "button"]) dialog.style.setProperty("--addon-" + name, "initial");
                if (eyes.watch) try { unwatch = eyes.watch([yes, title, text, sealed.frame || field], (e, seen) => { if (e === sealed.frame) fieldSeen = seen; else visible.set(e, seen); }); } catch (e) { unwatch = null; }
                watched = setInterval(look, 250);
                return true;
            }
            function lift() { // to the front, as it is
                if (!seat || me.over) return;
                const typing = field.style.display !== "none";
                seat = null;
                away = null;
                tabbing = false;
                if (unwatch) unwatch();
                unwatch = null;
                if (watched) clearInterval(watched);
                dialog.removeAttribute("open");
                dress();
                inField = waiting = false; // a press that was under way doesn't count
                sealed.moved();
                document.body.append(host);
                dialog.showModal();
                if (shown) show(...shown);
                mineNow = true;
                focus(typing ? field : dialog, true);
                yes.disabled = no.disabled = true; // the press that was under way doesn't count
                setTimeout(() => { yes.disabled = no.disabled = false; }, 400);
            }
            boxHost = host;
            boxEar = ear;
            if (!seat || !sit()) {
                if (seat) lift();
                else { document.body.append(host); dialog.showModal(); }
            }

            me.close = () => { if (me.over) return; me.over = true; if (unwatch) unwatch(); if (watched) clearInterval(watched); if (boxHost === host) boxHost = null; host.remove(); sealed.close(); };
            let first = true; // it was just asked for, by a press
            me.form = (error) => new Promise((resolve, reject) => {
                const use = (id) => { waiting = false; if (me.over || !asksNow()) return; if (!id) return draw(say("e.address")); me.id = id; resolve(); };
                askOwn = () => { // the page stands still while that window is open, and no code of it gets there
                    if (typeof ownWindow !== "function") return reject(problem("This browser has no way to ask.", true, "failed"));
                    const said = apply(ownWindow, page, [say("box.own"), typed]);
                    if (me.over) return;
                    focus(dialog, true);
                    if (typeof said !== "string") return; // "Cancel" there: the box is still here
                    typed = said;
                    use(idIn(said));
                };
                const go = () => { if (own) return askOwn(); waiting = true; sealed.ask(use); };
                const draw = (bad) => { me.plain = true; show(say("box.title"), { text: say(me.way === "new" ? "box.text" : "box.text." + me.way), field: true, wrong: bad, yes: say("box.go"), no: say("box.cancel"), go }); focus(spot(), first || mineNow, true); first = false; if (bad && seat) yes.scrollIntoView({ block: "nearest" }); };
                draw(error);
            });
            // Another tab of the panel is open, say, or the list has no room: then nobody would see a question
            const unseen = () => { try { return !!seat && (eyes.rect(yes).width === 0 || eyes.rect(seat).height < eyes.rect(dialog).height - 1); } catch (e) { return true; } };
            const asked = () => { if (!unseen()) return false; lift(); return true; };
            me.login = () => new Promise((resolve) => {
                show(say("login.title"), { text: say("login.text"), yes: say("login.go"), no: say("box.cancel"), go: () => { page.open(SITE_ADDRESS, "_blank", "noopener"); }, aloud: true });
                if (!asked()) focus(yes, first); // brought to the front, nothing is chosen: somebody may be in the middle of a word
                first = false;
                const look = () => { if (me.over) return; if (!needsLogin()) return resolve(); setTimeout(look, 1000); };
                setTimeout(look, 1000);
            });
            me.work = (name, n, of, videos, folders) => {
                if (me.over) return;
                me.plain = false;
                show(name ? say("work.title", { name: name.slice(0, 200) }) : say("box.title"), { doing: of ? say("work.text", { n: Math.min(n + 1, of), total: of }) : say(videos === undefined ? "work.look" : folders > 1 ? "work.in" : "work.found", { videos: (videos || 0).toLocaleString("en") + (videos === 1 ? " video" : " videos"), n: folders }), calmly: true, part: of ? n / of : null, no: say("work.stop") });
                if (root.activeElement !== no) focus(dialog); // not on "Stop": Enter, held a moment too long, would press it
            };
            me.many = (name, n) => new Promise((resolve) => {
                const before = seat;
                if (seat && !unwatch) lift(); // this yes makes many links at once. Where the browser can't say that nothing lies over the box, it is asked in front
                show(say("work.title", { name: name.slice(0, 200) }), { text: say("many", { name: name.slice(0, 200), n: n.toLocaleString("en") }), yes: say("many.go"), no: say("box.cancel"), go: resolve, aloud: true });
                asked();
                yes.disabled = true; // for a moment: a second press on what was there before doesn't count for this
                setTimeout(() => { yes.disabled = false; }, 400);
                if (seat === before) focus(no); // just brought to the front, nothing is chosen: somebody may be in the middle of a word
            });
            me.saving = (name) => { show(say("work.title", { name: name.slice(0, 200) }), { doing: say("work.save"), part: 1 }); };
            return me;
        }

        send({ here: true }); // a theme that was here first can say hello now
    }
})();
