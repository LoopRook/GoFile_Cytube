# CyTube GoFile Pro

A userscript (Tampermonkey or Violentmonkey) that connects GoFile and CyTube.

**Install or update:** https://greasyfork.org/scripts/576230-cytube-gofile-pro

**On CyTube:** queue random videos from your GoFile folders. Enter your API token and folders with the gear button.

**On GoFile:** every file and folder has a button that copies its direct link. A folder copies the links of everything in it, subfolders included, one per line. Links that exist already are used again. It uses the account you are logged in with. Direct links need GoFile Premium.

## 1.1

- The copy button works on GoFile's new pages, and folders have one too.
- Direct links that have expired, or are limited by a password, address or site, are no longer copied.
- Requests to GoFile go out one at a time, a second apart. When GoFile asks to slow down, the script stops at once and sends nothing for ten minutes. Version 1.0 did not, which could get an address blocked.
