// ==UserScript==
// @name         CyTube GoFile Pro 
// @namespace    http://tampermonkey.net/
// @version      1.1.1
// @description  Queue random videos from your GoFile folders in CyTube, and copy the direct link of a file, or of everything in a folder, with one button on GoFile
// @author       LoopRook
// @match        https://cytu.be/r/*
// @match        https://gofile.io/*
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_setClipboard
// @run-at       document-end
// ==/UserScript==

(function() {
    'use strict';

    // --- CONFIGURATION & STATE ---

    const QUEUE_DELAY_MS = 2500;
    const MAX_HISTORY = 10;

    let GOFILE_TOKEN = GM_getValue("GOFILE_TOKEN", "");
    let FOLDERS = JSON.parse(GM_getValue("FOLDERS", "[]"));
    let multiFolderCache = {};
    let history = [];

    // --- INITIALIZATION ---

    if (window.location.hostname === 'cytu.be') {
        initCyTubeUI();
    } else if (window.location.hostname === 'gofile.io') {
        initGoFileUI();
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
                row.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-right:5px;">${f.name}</span><button data-idx="${i}" class="gf-del btn btn-xs btn-danger" style="padding:0 6px;flex-shrink:0;">X</button>`;
                list.appendChild(row);
            });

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
                }
                GM_setValue("FOLDERS", JSON.stringify(FOLDERS));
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

        settingsBtn.onclick = () => {
            modal.style.display = 'block';
            overlay.style.display = 'block';
            renderSettings();
        };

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
    // time, a second apart, and at the first refusal nothing more is sent for ten minutes, from any tab.

    const REQUEST_GAP_MS = 1000;
    const COOL_DOWN_MS = 10 * 60 * 1000;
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

    function apiToken() {
        if (window.location.hostname !== 'cytu.be') { // on GoFile: whoever is logged in there
            try {
                const saved = JSON.parse(localStorage.getItem("gofile.accounts"));
                const found = saved.accounts[saved.activeId].token;
                if (found) return found;
            } catch (e) { /* the saved token, then */ }
        }
        return GOFILE_TOKEN;
    }

    function problem(text, stopAll) {
        const e = new Error(text);
        e.final = !!stopAll; // true: the next request would get the same answer
        return e;
    }

    function coolingDown() {
        const left = Number(GM_getValue("GOFILE_WAIT_UNTIL", 0)) - Date.now();
        return left > 0 ? problem("GoFile asked to slow down. Nothing is sent to it for another " + Math.ceil(left / 60000) + " min.", true) : null;
    }

    function api(path, body) {
        const mine = lastRequest.then(() => request(path, body));
        lastRequest = mine.catch(() => {}).then(() => new Promise(r => setTimeout(r, REQUEST_GAP_MS)));
        return mine;
    }

    function request(path, body) {
        return new Promise((resolve, reject) => {
            const wait = coolingDown();
            if (wait) return reject(wait);
            const token = apiToken();
            if (!token) return reject(problem("Log in to GoFile first, or enter your API token in the settings on the CyTube page.", true));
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
                    const status = (answer && answer.status) || "HTTP " + res.status;
                    if (res.status === 429 || status === "error-rateLimit") {
                        GM_setValue("GOFILE_WAIT_UNTIL", Date.now() + COOL_DOWN_MS);
                        return reject(coolingDown());
                    }
                    if (status === "ok") return resolve(answer);
                    reject(problem(REASONS[status] || "GoFile said no: " + status, !answer || (status in REASONS && status !== "error-notFound")));
                },
                onerror: () => reject(problem("GoFile can't be reached right now.", true)),
                ontimeout: () => reject(problem("GoFile can't be reached right now.", true))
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

    async function createLink(item) {
        const answer = await api("/contents/" + encodeURIComponent(item.id) + "/directlinks", { expireTime: NEVER, isReqLink: false });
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
        socket.emit("queue", { type: "fi", id: link, title: file.name, pos: position, temp: false });
    }
})();
