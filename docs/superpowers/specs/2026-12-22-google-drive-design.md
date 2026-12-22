# Saving trips to Google Drive

Approved 2026-12-22.

## Why
A trip lives only in the browser that made it. Losing that computer loses the trip, and it cannot be
opened anywhere else.

## What it does
1. **Save to Google Drive** (cover and Settings) uploads the trip, notes and original photos. Later
   saves send only new photos and the trip file.
2. **Open from Google Drive** (sample trip's cover and Settings) lists the saved trips and opens one.
   It stays the same trip, so saving it again updates the same copy.
3. When both computers changed the trip, the app asks which copy to keep. It never overwrites silently.
4. The cover shows when the trip was last saved online, and whether there are later changes.

## Not included
- Saving by itself after every edit: Google's sign-in is short-lived and renewing it needs a click.
- Sharing with other people, merging two changed copies, deleting the Drive copy from the app.
- Saving the sample trip.

## Approaches
- **Google Drive (picked):** no server, no cost, only the traveller holds the photos.
- **Our own accounts and storage:** needs a login system, a server and paid storage, and makes us
  responsible for everyone's photos.

## How
- Scope `drive.file`: the app only sees files it made or that the user opens with it.
- In Drive: `WanderSketch / <trip title> /` with one file per photo and `<trip title>.wandersketch.json`.
  Files are found by private labels (`appProperties`), so renaming or moving them is fine.
- Photos go up first and the trip file last, so a save that stops half way leaves the last good copy,
  and the next save skips photos that are already there.
- Every save gets a random `saveId`, kept in the trip file and on this computer's trip (`online`).
  A different `saveId` in Drive means another computer saved since. It is checked before the photos
  and again just before the trip file is written.
- `online.changed` is set by every edit. An edit made during a save counts as a later change.
- Opening keeps the trip and photo ids. Photos already in this browser are not downloaded again. If
  opening fails, the photos it added are removed, except after a lost connection, so it can carry on.
- Sign-in runs out after about an hour. The job then waits and shows **Continue**.
- Photos left in Drive that a newer copy does not use are never deleted.
- Before the trip file is sent, its `saveId` is remembered in this browser, so a lost reply does not look
  like another computer's save.
- When the known copy is not in the signed-in account, the app asks before sending a whole new copy.
- Swapping in the Drive copy warns how many photos on this computer would be deleted.
- Tabs tell each other about saves, so an old tab cannot save over newer notes.

## Setup outside the code
Google Cloud project `wandersketch-517805`: turn on the Google Drive API and add the `drive.file` scope.
In Testing mode the approval runs out every 7 days, and publishing the app removes that.
