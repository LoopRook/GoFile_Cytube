# CyTube GoFile Pro

A userscript (Tampermonkey or Violentmonkey) that connects GoFile and CyTube.

**Install or update:** https://greasyfork.org/scripts/576230-cytube-gofile-pro

**On CyTube:** queue random videos from your GoFile folders. Enter your API token and folders with the gear button.

**On GoFile:** every file and folder has a button that copies its direct link. A folder copies the links of everything in it, subfolders included, one per line. Links that exist already are used again. It uses the account you are logged in with. Direct links need GoFile Premium.

## 1.4

- **Connected folders for the CyTube theme (Basalt):** in the theme's Lists, "Add a Gofile folder…" opens one box: paste the folder's address and press "Add folder". The folder's videos become a list, and new videos are added once a day while CyTube is open.
- While a folder is read, the box counts along ("Reading the folder… 120 videos found"), and the video links are counted as they are made. Stop works at any time.
- The second between two requests to GoFile now holds across all open tabs, on cytu.be and gofile.io together.

## 1.1

- The copy button works on GoFile's new pages, and folders have one too.
- Direct links that have expired, or are limited by a password, address or site, are no longer copied.
- Requests to GoFile go out one at a time, a second apart. When GoFile asks to slow down, the script stops at once and sends nothing for ten minutes. Version 1.0 did not, which could get an address blocked.
