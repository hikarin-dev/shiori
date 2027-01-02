# Changelog

## v1.4.19 — 2027-01-03

### Fixed

- Shiori on shiori.cc gets new versions again after you switch its library to Shiori Desktop, or back. It stayed on the old version without telling you.

## v1.4.18 — 2027-01-02

### Fixed

- The reader settings' tabs no longer show on top of each other in Firefox on a phone.

## v1.4.17 — 2027-01-02

### Added

- **Connect a phone with a QR code.** In Shiori Desktop, turn on **Open to other devices** in **Settings → System**, then scan the code it shows. You can still type your computer's address instead.
- Your computer's library on another device now works in Firefox too.

### Changed

- The connection between shiori.cc on another device and Shiori Desktop is now encrypted. Update Shiori Desktop for this.

### Fixed

- Shiori installed from shiori.cc on a phone no longer shows the address bar while it uses your computer's library. If it still does after updating, close Chrome completely and open Shiori again.

## v1.4.16 — 2027-01-02

### Added

- **See how many pages you have left to translate.** If your Shiori Translate plan has limits, **Settings → Translation** shows the pages left this hour, today and this month, and when each resets. While you translate, one line on the page shows the same.
- When a gallery has more pages than you have left, Shiori offers to translate the first ones. Translate it again later to continue with the rest.

### Changed

- If your plan chooses the translation models for you, **Settings → Translation** no longer shows settings for them.
- If the translation server stops offering a model you chose, Shiori uses one it does offer instead of stopping with an error.
- When a translation can't start because of a limit, the message says which limit and is in your language.

## v1.4.15 — 2026-12-29

### Added

- **Your computer's library on your phone, as an installed app.** Install Shiori from shiori.cc on a phone, tablet or another computer, choose Shiori Desktop under **Location** in **Settings → Storage**, and enter your computer's address. Turn on **Open to other devices** in Shiori Desktop first: it shows the address. After that, it works over your own network without internet. This needs Chrome or a browser like it, as Firefox blocks the connection.

### Changed

- Shiori installed on a phone keeps the phone's status bar, with the time, Wi-Fi and battery, in the color of the page. **Full screen** in **Settings → Appearance** still hides it.

### Fixed

- The other versions of a gallery you kept load again when its source runs in the browser extension.
- When a version's source isn't available, Shiori says so at once, not after two minutes.

## v1.4.14 — 2026-12-27

### Changed

- When a repository lets you choose which of its sources a link offers, adding a new link from it now replaces the old one, and the sources you installed keep getting updates. Only links from the same repository can do this.

### Fixed

- In Firefox, the chart in **Settings → Storage** shows each kind of data as its own slice again, not one full ring in a single color.

## v1.4.13 — 2026-12-27

### Added

- **Your search stays with you** as you move between the library, Browse and a source, also after a stop in Settings or the reader. It clears when you press the Shiori logo, choose the page you are already on, or open Shiori's own address. You can turn this off with **Keep search** in **Settings → Library**.
- **Settings → Storage** opens with a chart of what is stored: original pages, translations and details, and page thumbnails, with the number of galleries and images. Point at the images to see them by page resolution.

### Changed

- The extension's own settings are redesigned, with shorter wording: saving the pages you read, how many pages to load ahead, and the Shiori addresses it works with.
- **Settings → Reader:** Study Mode has a new preview, drawn as a strip of manga, and the font and furigana options share a line. As text, the words can be selected while you hold **Ctrl**, as in the reader.
- **Settings → Storage:** backup descriptions are shorter, and **Library upgrades** only shows when there is something to upgrade.
- **Settings → Extension:** the **Sources** card only shows once a repository offers a source.
- The **About** window no longer fills the height of the screen.

### Fixed

- In the browser extension's settings, you can add Shiori addresses and change the default one again.
- In Firefox, the extension connects to a Shiori at an address with a port, such as one on your own network, once you add it.
- In light looks, the resolution labels in the image count's tooltip show their boxes again.

## v1.4.12 — 2026-12-27

### Changed

- Installing sources now works the same way in Chrome and Firefox. In Chrome, if user scripts are off, Shiori asks in its own dialog when you press **Install**, opens the page with the switch, and installs the source once you turn it on.
- In Chrome, every source now needs user scripts allowed, as in Firefox. If you turn them off, all installed sources are greyed out in **Settings → Extension** until you allow them again, with a button that takes you there.
- User scripts are no longer listed under **Behaviour** in **Settings → Extension**. The message above your installed sources replaces it.

### Fixed

- Choosing which chapters of a series to download, such as the next 5, now downloads only those. With the browser extension, it downloaded the whole series.
- **Settings → Extension** shows what your browser allows as soon as you come back to the tab, without a reload.

## v1.4.11 — 2026-12-27

### Added

- When your browser no longer lets installed sources run, they are greyed out in **Settings → Extension**, with a message that says what to allow and a button for it.

### Changed

- In Firefox, sources that load through a tab of their own site now keep that tab hidden. Firefox asks you to allow this when you install one. If you already have one installed, press **Allow** beside it in **Settings → Extension** to keep using it. The tab only shows if the site has a check for you to pass.

### Fixed

- In Firefox, the extension's popup no longer opens without its border now and then.

## v1.4.10 — 2026-12-27

### Added

- **Sources you install yourself.** In **Settings → Extension**, add the address of a repository, then install, update or uninstall the sources it offers. They work in Shiori Desktop, and in Chrome and Firefox with the browser extension. A source can have settings of its own, such as a key for its site.
- **Versions of a series.** Where a source has a series in several languages or from several groups, its page has a dropdown to switch between them, and you can add and name versions of your own in edit mode. A single gallery's other languages are listed the same way.
- **Browse** opens with every source's icon at the top, can search as you type (**Settings → Browse**), and a chapter's pages open under its row before you read it.
- **Better filters in Browse:** tags to include or leave out, ranges of numbers and dates, and a search inside long lists. Long groups fold and say how many you picked.
- **Download asks which chapters:** the next one, the next 5, 10 or 25, the latest, or all, in the version you choose. The next ones carry on from the page you left. Where a source has more than one picture quality, it asks which, and can remember your choice.
- **Library upgrades** in **Settings → Storage**: one button that brings an older library up to date.
- **On phones, the navigation is a bar at the bottom of the screen**, or at the top if you prefer. Shiori can be installed as an app again and fills the whole screen, and **Settings** can go full screen where it can't be installed.
- Choose how many pages are loaded ahead as you read, or the whole chapter.

### Changed

- **The browser extension no longer comes with sources of its own.** After updating, add a repository in **Settings → Extension** and install the ones you use. What you have already saved stays in your library.
- The extension for Firefox is back. It needs Firefox 140 or later (142 on Android), and asks for permission to run sources the first time you install one. From this version on, Firefox updates it by itself.
- Chapters are listed newest first. One button switches the order for every list.
- The page name in the header goes to that page or reloads it, and the arrow beside it opens the list. Dragging down on a button that has a list opens the list too.

### Fixed

- In fit height, translated pages no longer flash a scrollbar and shift for a moment as you turn pages.
- Shiori can be installed from the browser again.

## v1.4.9 — 2026-12-14

### Fixed

- Scrolling the page strip very fast no longer leaves most pages grey while it catches up on pages you've already passed: far more of the pages you scroll past are drawn, and the pages where you stop appear sooner.
- Dragging the progress bar quickly in single or double page now loads the pages around where you are and where you're heading, instead of pages you've left behind.
- The loaded pages shown on the progress bar's debug view now match what's actually on screen.

### Changed

- Pages are prepared using more of your computer's processor cores (up to 8), so double page keeps up better when you flip fast.

## v1.4.8 — 2026-12-14

### Changed

- Flipping through pages very fast in single or double page now shows far more of the pages you pass, and the scroll wheel no longer stutters or lags behind on large pages. When you stop, the page you land on appears first.
- The reader uses less memory while you rest on a page.

### Fixed

- Galleries whose translation is kept in layers no longer fall behind when you flip through them quickly, and the page you stop on appears sooner.

## v1.4.7 — 2026-12-13

### Added

- Page thumbnails are saved once with your library, so a gallery's overview and the reader's thumbnail strip show them at once on later visits. Each gallery's size tip shows how much its thumbnails take, and **Settings → Storage** shows the total with a **Clear thumbnails** button.
- **Pages at screen size** (Reader settings → Display → Debug, on by default): each page is drawn at the full resolution its size on screen can show, which keeps fast reading smooth with large pages. Turn it off to always draw pages from the original.

### Changed

- Opening a gallery in the reader is faster, most of all a translated gallery in Shiori Desktop's library. The reader starts loading as soon as you point at **Read** on an overview.
- When you reload the reader, its controls appear sooner.
- Single and double page load pages ahead in the direction you're reading, as the scroll strip does.
- With a translation shown as text, a page and its text appear together. While a translated page is still loading, the previous page stays up instead of showing the new one without its text.
- **Dim pages** stops at 80%, so a dimmed page can't be mistaken for one that hasn't loaded.
- **Clear All Cache** is now **Delete All Galleries**, and other wording no longer calls your galleries a cache.

### Fixed

- The outline of translated text lines up with its letters at every zoom level, and a thick outline no longer makes zooming lag.
- Long series scroll smoothly with the thumbnail strip open.
- Reader settings respond faster, and the page menu, page properties and feedback open faster the first time.

## v1.4.6 — 2026-12-11

### Added

- In Study mode, a translation the reader shows as text uses the same lettering font as the translated page, with its bold and italic. Each font is downloaded once and kept. This works for pages translated from now on with a newer text detector.

### Fixed

- The original text shown over a page is now the same size as the lettering on the scan, instead of noticeably smaller. Pages translated before keep their old size until they are translated again.

## v1.4.5 — 2026-12-11

### Fixed

- In Shiori Desktop, pages that a Browse source serves scrambled are put back together again, so they open and download instead of failing.
- In Shiori Desktop, page thumbnails and covers are made in the background again, so the reader stays smooth while they load.

## v1.4.4 — 2026-12-11

### Added

- A translation's progress bar shows three things at once: the pages uploaded, the pages whose text has been read, and the pages finished. While pages are going up it says **Uploading 8/20**.
- **Settings → Translation** offers a server's newer text detectors where it has them, with **Translate sound effects** and **Match font styles** for the ones that support them.

### Changed

- Translating starts sooner: a gallery sent in parts begins as soon as its first pages arrive, instead of waiting for the whole upload.
- In light mode, progress bars are yellow on a dark track, so they are easy to see.
- The reader no longer downloads two font files it never used.

### Fixed

- Progress bars no longer show a thin line of another colour around their edges.
- Page buttons, an overview's buttons and the library's sort box are the same height as the controls beside them again.

## v1.4.3 — 2026-12-07

### Added

- An empty library now welcomes you, with **Import** right there and Shiori's bookmark, which tells you how to get started when you click it. A search or filters that find nothing say so, with a button to clear them.
- **Import** offers **Files** or **Folder**, so you can pick a whole folder to import as well as drop one.
- Cards in Browse's lists have a **Download** button among their quick actions, shown the way your library's quick actions are, and show a download's progress like a library card. A series' card shows how many chapters it has when its source says.
- A series' **Download**, on its overview and on Browse, offers **Next chapter** in place of **First chapter** once the chapters before it are in your library.

### Changed

- A gallery's overview opens much faster from the library: its cover, details and backdrop appear together, with no "Loading…" in between, and it starts at the top of the page.
- In the reader, in single and double page, the mouse wheel turns pages whenever the whole page is on screen, including when zoomed out, not only at fit height.
- The **Import** menu and the app's other menus look and move like the page menu: the same highlight under the pointer, and they unroll as they open and close.
- Hovering over library cards takes less work, so it stays smooth on long pages.
- Horizontal scrollbars have rounded ends, like vertical ones.

### Fixed

- With the floating navigation bar, an overview's blurred backdrop reaches the top of the window instead of starting below the bar.
- Going back to the library, the sources' icons no longer flicker and long gallery ids are shortened straight away.
- A tab left open now checks for a new version every 10 minutes while you're looking at it, so it no longer stays on an old version until the browser restarts.
- The keyboard focus outline is no longer cut off at the edge of scrolling lists and dialogs.

## v1.4.2 — 2026-12-06

### Added

- **Settings → Appearance**: choose a **Theme** (Classic, Marshmallow or Mochi), dark or light **Mode**, and an **Accent** colour (Default, Pink or Crimson) for buttons and highlights. Every theme has both modes and takes any accent.
- Three more choices there, for any theme: a **Navigation bar** across the full width or floating, **Borders** drawn as a line or a soft shadow, and **Card covers** edge to edge or set in from the card's edges.
- **Settings → Translation**: link a Shiori Translate account. **Link account** shows a code to approve on Shiori's account page; once linked, the row says whose account it is, with **Manage account** and **Unlink**. **Create account** opens the sign-up page.
- Safe Mode works on Browse too: its button is in Browse's header, and while it is on, covers are blurred and titles, ids and tags are hidden, as in the library.
- Browse's search box works like the library's, with the filters each source's search accepts, and clicking a tag or a language's flag on a card adds it to the search.
- Browse's lists use the library's keys: the arrow keys and A/D turn the page, Shift+arrow goes to the first or last page, and W/S scroll.

### Changed

- Shiori has a new icon and a rounder typeface. Classic keeps its colours and now has a light mode.
- Cards have rounder corners and an even outline at every zoom level; the card under the pointer is outlined in the accent colour.
- Search boxes are rounded, and a focused field is outlined in the accent colour.
- **Most Recent** sorts galleries by when they were added to the library. A work kept from Browse counts from when you downloaded it.
- Translation runs on Shiori Translate, set up by linking an account. Setting up a server of your own isn't offered for now; one you already set up keeps working.
- A long gallery id on a card is shortened instead of taking a second line.

### Fixed

- In Shiori Desktop, text is as sharp as in Chrome; it was drawn thinner.
- After dragging a card onto nothing, its quick action buttons no longer stay shown until you click elsewhere.
- A chapter whose source doesn't list its page count opens normally instead of being treated as empty.

## v1.4.1 — 2026-12-05

### Added

- **Browse**: a new page for finding, reading and downloading works from their sources without leaving Shiori. It is in the page menu and the library's header wherever there is something to browse. Shiori's own sources work in Shiori Desktop, and on the website while its library is Shiori Desktop's.
- The Browse page has a row for each source, with its lists (**Popular**, **Latest** and others) in a menu beside its name. **See all** opens a list as a grid of cards like the library's, with the source's search, filters and sort where it has them. The search box searches every source at once, or opens a pasted link.
- A work on Browse opens on a page like the library's overview: its cover and details, **Read from start**, **Download** and **Source**, and its chapters or its pages' thumbnails. A series lists every chapter its source lists, locked ones in their places.
- Reading from Browse doesn't add a work to the library. Its pages are kept for a while under **Recently read**, each with the time it has left, and **Download** keeps it in the library.
- **Settings → Browse**: how long pages read from Browse are kept (1 day unless you change it), the space they use and **Clear**; a switch for each source, their order changed by dragging; and, in Shiori Desktop, **Sign in** for sources with accounts.
- **Settings → Library → Galleries per page**: 25, 50, 75 or 100, or **Continuous**, which keeps loading as you scroll. Browse has the same choice in its own settings.
- A series from one of Shiori's own sources has a **Download** on its overview: **First chapter**, **Latest chapter** or **All chapters**.
- Galleries from Shiori's own sources show the source's icon and a short id on their cards.

### Changed

- Pinning the top bar is a setting, **Settings → Library → Pin the top bar**; the header's pin button is gone.
- In the reader, the fit button goes to fit height first from a zoom. In single and double page fitted to the window's height, each notch of the mouse wheel turns a page.
- A download's progress bar follows its pages: 3 of 12 pages is a quarter of the bar.
- A locked chapter's row on a series' overview is shown quietly and opens nothing, and **Read from start** opens the first chapter that isn't locked.
- A library page holds 25 galleries unless you choose another number.

### Fixed

- Adding a long series to the library is much faster.
- Shiori keeps working after a browser's page translation has been used on it: numbers and sizes stay in Shiori's own language.

## v1.4.0 — 2026-11-27

### Changed

- Shiori's interface is rebuilt. It looks and works as before, but going between the library, an overview, the reader, Settings and the tasks page no longer loads a new page: an overview opens at once, and **Back** returns to the page as you left it, scrolled where it was, with its covers and opened rows still there.
- Settings and every dialog share one set of sizes for their fields, buttons and text. Menus, dialogs, notices and tooltips look and behave the same everywhere, the reader's included: its page menu, page properties, Reader settings and the keyboard shortcuts.
- Buttons are white with a light outline, the accent colour is kept for what is on or chosen, and nothing gets darker when you point at it. The header is the same on every page.
- Delete, remove and other actions that can't be undone are in a brighter red, told apart from the accent colour.
- A scrollbar in a dialog or a list with rounded corners stays clear of the corners.
- When a new version is ready while Shiori is open, open tabs keep running the version they started with and show **A new version of Shiori is ready**; **Update** brings every tab to the new version together. With every tab closed, the next visit opens the new version.
- An update downloads only the files that changed, and Shiori opens from the files it keeps, without asking the server about each one.
- On a phone or tablet, a dialog's close button and Settings' switches are easier to tap.
- The Folders card says why folders can't be used in browsers that don't allow it.

### Fixed

- A deleted gallery stays deleted: deleting a gallery and importing it again at once, deleting one while it's translating or downloading, or replacing a PDF or archive with another of the same name no longer brings the old one back.
- In Shiori Desktop, a library folder on a drive that stops answering no longer holds up checks of your other folders.
- A series change made while another app uses the same folder is saved whole or not at all: part of it is no longer saved while the rest is dropped.

## v1.3.0 — 2026-11-20

### Added

- **Library folders** (**Settings → Storage → Library storage**): your library can live in folders you choose. In a browser, **Add folder…** picks a folder on your computer and Shiori keeps galleries there as files, beside the ones in the browser's own storage (Chrome or Edge on a computer; other browsers and phones keep browser storage). In Shiori Desktop, one library can now span several folders, on different drives.
- New galleries are saved to the location marked **Default**; **Set as default** on another one changes that. Each location shows how many galleries it holds and their size.
- A gallery moves to another library folder from its overview (**Move to…**). In Shiori Desktop a move within one drive is done at once, with no picture written again.
- **Remove** takes a folder out of the library: its galleries leave the library, their files stay where they are, and adding the folder again brings them back. It can move the galleries to another location first. **Hide** keeps the folder in the list and leaves its galleries out of the library until **Show**.
- ZIP and CBZ archives, folders of pictures and PDFs you put into a library folder join the library and are read where they are. Shiori doesn't change or delete them: translations and other additions are kept beside them, and deleting such a gallery only removes it from the library.
- **Rescan** finds galleries added, moved or deleted outside Shiori, in one folder or in all of them. Adding, scanning and removing a folder show as tasks on the tasks page. A folder on a drive that was away is read again once the drive is back.
- Shiori Desktop and a browser can use the same folder, one at a time. Adding a folder another app uses asks first (**Use anyway**); the app it was taken from marks it **Used elsewhere**, still reads its galleries but refuses changes to them, and **Take back** returns it once the folder has been scanned.
- **Needs attention** on a folder lists what Shiori found and left alone: a file it couldn't read, a damaged or missing file, a copy of a gallery, files it didn't make, or a gallery changed in both apps.
- The reader opens a gallery where you left off; **Read from start** in the overview opens its first page.
- When a translation ends, it says how many pages it skipped because their picture had changed.

### Changed

- In Shiori Desktop, the library folder's settings moved from **System** to **Storage**, and **Change…** made way for **Add folder…**: the library keeps its folder and gains others. A library from an earlier version carries over at the first start.
- Favorites and where you stopped reading belong to your library and aren't written into a gallery's folder, so a folder handed to another app carries none; backups and exports still include them.
- Deleting a gallery whose library folder can't be reached, or is in use by another app, is refused and says why; nothing changes until the folder is back.
- On the tasks page, the tooltip of the tag saying where a job runs is shorter: it says what stops the job.

### Fixed

- Shiori Desktop no longer deletes a file you put into a gallery's folder, a series' folder or an archive yourself when it archives, unpacks or deletes that gallery: your file stays, and the folder is listed under **Needs attention**.
- A backup made while a picture can't be read names it among the pictures it couldn't read, instead of leaving it out without saying so.

## v1.2.6 — 2026-10-26

### Added

- Dropping several titles at once (a folder of them, or many files) makes one import job. Before anything is written, Shiori says how many titles it found, how big they are and what it can't read or will leave out, and **Import** starts it. A panel under the library's toolbar, and on the tasks page, follows the job: titles done, skipped and failed, its pace and the time left, each title's state, and a note if it goes quiet. Each title's card appears as soon as that title is in.
- Importing something your library already has skips it, matched by its contents, and a title whose import was cut short carries on from where it stopped. A file that changed since imports as a new title.
- Imports carry on in the background. In a browser they keep going across pages and reloads, and after the tab that started them closes, as long as any Shiori tab stays open, even one in the background (a drop that includes a PDF still needs its tab). In Shiori Desktop they keep going whatever its windows do. A drop made while another is importing waits its turn and says so; importing a single title or replacing a gallery's images goes ahead between a long job's titles.
- Every job on the tasks page and in the import panel says where it runs (this tab, another tab, a Shiori Desktop window or its background, the browser's background worker, and so on), and pointing at that tag says what would stop the job.
- With your library in Shiori Desktop, translations run in Shiori Desktop, whether you start them in its window or in a browser tab using that library: closing the tab or the window doesn't stop them; quitting Shiori Desktop does.
- The page name in the header is a menu of Shiori's pages: pick one to go there.
- A chapter's number in the overview opens its source page in a new tab, as a library card's does.
- The About dialog links to Shiori's GitHub repository.

### Changed

- Importing a very large folder (tens of gigabytes) no longer runs out of memory: pages are read straight from your files and written once.
- A file Shiori can't read, such as one whose path is too long, fails on its own and is named in the summary, instead of stopping the whole drop.
- A drop no longer puts placeholder cards in the library; each title's card appears once it's in.
- Every dialog's close button, and the notice's, is the same X.
- In study mode, a text's outline sits under the text with rounded corners: a thick outline no longer covers the line above or grows spikes at sharp corners, the inside of small dots and curls stays filled, and find-in-page finds each text once.
- On a phone or tablet, tapping a library card opens it: the card no longer grows, and its quick buttons are left to the overview. A favourite still shows its heart.
- The overview's page tiles are prepared ahead, so scrolling through a gallery finds them ready, and a tile not ready yet shows a plain background instead of a broken image.
- In the reader settings, the header and the tabs stay put while a long tab scrolls.
- On a phone, the reader's top bar makes room the way the library's does, and on touch screens the keyboard shortcuts button is gone.

### Fixed

- Restoring a backup no longer leaves out a gallery whose re-download was cut short.
- A tap on a touch screen no longer leaves a tooltip showing.
- In Firefox on Android, the reader's bottom controls and progress bar no longer disappear after turning a page.
- Spinning the mouse wheel fast through the scroll strip keeps up: the pages are there as you reach them.
- The next-chapter button at the end of a chapter opens the next chapter at its first page, not its second.
- Dragging the progress bar out to the thumbnails no longer flashes an arrow cursor.
- A download started from a browser tab whose library is in Shiori Desktop no longer shows as stuck on "Contacting download helper…" in pages opened afterwards.

## v1.2.5 — 2026-10-22

### Added

- A tasks page lists every job under way (downloads, translations, imports and chapter-info fetches), including ones the library doesn't show, like a chapter inside a series or a gallery on another page. Open it by adding `/tasks` to Shiori's address. Each job has a row with its progress and a Stop button, so a gallery downloading and translating at once has two; **Stop all** stops every one. A job that has gone quiet says for how long.
- While a gallery downloads, its download button is a Stop button, on the library card and on a chapter in the overview, as the translate button is while it translates. A stopped download keeps the pages it saved, and downloading again carries on from there.
- An import can be stopped from the tasks page. The pages it already brought in stay, and importing the same file again picks up where it stopped.
- The reader settings come in three tabs, the most used first: **Reading**, **Pages** and **Display**. They keep their place from tab to tab, and every change applies at once.
- **Reader settings → Display → Navigation bar** chooses **Classic** (the top bar) or **Modern** (the side controls). **Position** puts the modern one's buttons along any edge, at its start, centre or end: twelve places in all. Click through the picker's edges and places, or drag to where you want it.
- **Reader settings → Display → Progress bars** picks the edge of the page bar and of the auto-scroll bar the same way, or turns either off. The auto-scroll bar runs across the top or bottom of the window.
- **Pause when going back up** (**Reader settings → Pages**): turned off, scrolling back up or turning a page back leaves auto-play playing.
- **Smooth page scrolling** (**Reader settings → Pages**): in the scroll strip, going to another page glides there; turned off, it's there at once.
- The side controls end with a go-to-top button, ready once the scroll strip is scrolled down. It works while auto-play plays.
- **N** hides and shows the controls, as **X** does.
- Shiori Desktop can open your library to other devices on your network (**Settings → System → Open to other devices**): phones, tablets and other computers can then open it in a browser at the addresses shown there. Anyone on your network can then read and change your library. The change applies once Shiori restarts.

### Changed

- The side controls no longer have a pin button: **X**, **N** or a double-click hide and show them.
- The side controls keep up with the window as you resize or zoom it, instead of trailing behind. When the window is too small for them, the panels in the corners make way one at a time and glide there; with no room at all, the home button stays in view.
- In single and double page, a page shorter than the window stands in its middle.
- Auto-play keeps playing while the reader settings are open; other dialogs still pause it.
- Fit and zoom stand at the bottom right with the classic top bar too, and hide with the controls.
- The classic top bar's title lights up when you point at it.
- On a phone, the library fits the screen: the search has a row of its own, cards come two to a row with their buttons under the gallery number, and a chapter's buttons in the overview take a line of their own.
- On a touch screen, the buttons in the library, the overview and the reader are big enough for a finger.

### Fixed

- A finger on a library cover scrolls the library instead of starting to merge galleries.
- At display scaling like 125%, the reader's side controls and dialogs no longer shift slightly when the scrollbar appears or disappears.
- Double-clicks in a row toggle the controls each time.
- A key pressed after clicking a button no longer leaves a focus ring on it, or keeps hidden controls showing.

## v1.2.4 — 2026-10-19

### Added

- The reader can keep its controls at the side instead of the top bar (**Reader settings → Navigation**): a chapter pill at the top right, a column of buttons down the right edge (home, overview, reading mode, translate, study, thumbnails, auto-play, settings, shortcuts and pin), and fit and zoom at the bottom right. It's the starting choice for anyone new to the reader; the top bar stays for everyone who has read before.
- The side controls can be hidden: press **X**, double-click beside the page, or use the pin. They come back while you point at the right edge or the bottom-right corner.
- The chapter pill steps to the previous or next chapter, and opens a list of the series' chapters to jump to.
- Auto-play, in every reading mode: press the play button (now also on the top bar, left of the reading mode) or **K**. The scroll strip scrolls on by itself; single and double page turn the page after a set time, with a thin bar along the bottom of the page showing how much is left, and a page taller than the screen scrolls down on its way.
- Drag a play button to change the auto-play speed, the way you'd drag a number in an image editor: up or right for faster, down or left for slower. Keep the pointer against the edge of the screen to keep going.
- Auto-play stops when you scroll back up, turn back a page, change chapter or reading mode, or reach the end; it waits while settings or a dialog is open.
- **Reader settings** has an auto-play speed (20–1000 px/s in the scroll strip, 60 to 1 seconds a page in single page, 120 to 2 in double page) and a way to dim the pages.
- Pointing at a page on the progress bar, or at a thumbnail, gets that page ready, so a click there shows it at once. Pointing at the progress bar also gets the thumbnails around it ready.
- **Reader settings → Debug → Show loaded pages** colours the pages the reader holds ready on the progress bar.

### Changed

- The thumbnail strip follows the page lazily: it stays where you put it, follows once the current page passes its middle, pushes along at its edges instead of letting the page slip out of view, and only jumps when the page is far out of sight. In single and double page it keeps up with every page turn at once.
- In single and double page, a click turns the page only when it lands on the page itself; the space beside the page is left free.
- Zooming in or out now turns off fit width or fit height in single and double page too, carrying on from the size the page was shown at.
- Dragging the thumbnails out of the progress bar keeps them only if you let go with the strip all the way out; while you still hold it, you can bring it back in.
- The progress bar grows half as thick when you point at it, a left or right progress bar runs the full height of the window, and a double-page spread shows a line between its two pages.
- The address in your browser follows the page you're reading, without adding to your history, so a reload or a copied link opens on that page.
- Scrubbing the scroll strip from the progress bar or the thumbnails glides along smoothly instead of in steps.
- A jump far ahead in the scroll strip starts loading where it's going straight away, so the pages there show sooner.
- The reader keeps a few more pages ready around the one you're reading.
- Tooltips now change the moment you click a button, without moving the mouse.

### Fixed

- Jumping back and forth between far pages on the progress bar could stop pages from loading at all until the reader was reopened.
- A long series with many missing pages no longer slows the reader down.
- Scrubbing a middle chapter from the progress bar now stops at the top of its first page and the bottom of its last, and no longer snaps back to the top when the pointer leaves the window.
- Scrubbing in single and double page is fast again.
- Double-clicking a page no longer highlights it in blue.
- Shiori Desktop: an import keeps running when you open a gallery's overview or the reader, reload the window, or close it to the tray. An open reader or overview shows the pages as they arrive.
- Zips bigger than 2 GB can be imported.
- Library cards take changes in place: covers stay put, a card you're pointing at stays grown, and a gallery that was just imported or downloaded shows up.

## v1.2.3 — 2026-10-16

### Added

- On a series overview, every chapter and volume row has a grip at its left edge: drag it to move the row. The rows you pass slide aside to show where it will land, the page scrolls along near the top or bottom of the window, and **Escape** puts the row back. The up and down arrows still work, and now slide the rows into place too.
- A zip, or a dropped folder, that holds chapter folders now imports as a series: a chapter for each folder with pictures in it, named after that folder. Pages go in natural order, folder by folder, and hidden files (and the `__MACOSX` folder a Mac adds to its zips) are left out.

### Fixed

- Reordering chapters on a series overview no longer rebuilds the whole page: the covers stay on screen instead of flashing a placeholder, and only what changed is updated. A chapter's download or translation updating its row works the same way.
- A chapter's page grid you've opened on the overview stays open while its pages download, and shows new pages as they arrive.
- After moving a chapter with its arrows, only the row under the pointer shows its buttons.
- The text on library cards — ids, titles and tags — no longer turns thinner for a moment while a hovered card grows or shrinks.
- A library card whose gallery changed while you hovered it now shrinks back smoothly when you move away, instead of snapping shut.
- Shiori Desktop: deleting a gallery whose folder is open in an Explorer window no longer upsets Explorer — the window steps out of the folder on its own. A folder that can't be moved while an Explorer window is open inside it is moved as soon as the window leaves.

## v1.2.2 — 2026-10-10

### Fixed

- A website that uses your Shiori Desktop library now opens from the app files your browser keeps: it starts up to a couple of seconds sooner, and it opens offline too.
- Galleries from a source that names them with letters as well as numbers can now be saved to your library and found again.

## v1.2.1 — 2026-10-09

### Fixed

- Shiori Desktop can import full backups of 4 GB and more again. In 1.2.0 it said such a backup was incomplete ("its last part, which lists what it holds, is missing") even when the file was whole; the backup itself was fine and imports as it is.

## v1.2.0 — 2026-10-09

### Added

- Backups now run in a progress window that shows how far along they are and about how long is left, with **Cancel**. Until it finishes, the page behind it can't be used or left by accident, other Shiori tabs can't start another backup or clear the library, and Shiori Desktop asks before quitting.
- Dropping a backup on the library page restores it in the same progress window.
- Before restoring, Shiori checks the whole backup and shows what it holds: when it was made, how many galleries and pages, and its size. Nothing is written until you choose **Restore**. Galleries that can't be restored are listed and left out, and the rest is restored.
- If a restore stops part-way, importing the same file again offers to carry on where it stopped instead of writing everything again.
- **Settings → Storage → Check a backup file** reads a backup through and checks that it is complete and intact, without changing your library.
- Full backups now record a checksum for every picture, so restoring or checking one confirms each picture is exactly the one saved. Backups made by 1.2.0 can't be opened by older versions of Shiori; backups from older versions still import.
- Shiori Desktop makes full backups itself: you choose where the file goes, it's written straight there, and Shiori shows where it was saved, with **Show in folder**.

### Changed

- Importing a full backup into Shiori Desktop is about three times faster, and its galleries are complete in your library folder when the import finishes.
- A backup is recognised by what's in it, not by its name: a large backup your browser left as `Unconfirmed ….crdownload` after its download failed at the very end can be imported or checked as it is, without renaming it.
- Making a full backup in the browser now reads every picture once to check it before handing the file to your downloads, so a picture that can't be read is reported instead of breaking the download partway.
- Backups now carry only your display and reading preferences. Which library a device uses, its connection to Shiori Desktop, your translation server's address and access token, and other details of the device stay behind — also when you restore a backup made by an earlier version.
- When a website uses the Shiori Desktop library, full backups are made in Shiori Desktop (**Settings → Storage → Export** there).
- Backup files are named after your local date.

### Fixed

- Restoring a gallery whose pages already belong to another gallery in your library no longer takes them away from it; that gallery is left out and listed.
- A restore that stops part-way (out of disk space, Shiori Desktop closed) no longer leaves a gallery half-written, and says how many galleries were restored.
- A gallery that already had more pages than the backup shows its true page count after a restore.
- Restoring gallery details (`.shi`) no longer resets the page count of a gallery it couldn't read at that moment.
- A gallery that changes while a backup is being made is saved as it is at the end.

## v1.1.2 — 2026-10-09

### Fixed

- A full library backup is now saved as an ordinary download of one `.shioridb` file, which your browser lists with its size and time left. The way 1.1.1 saved it could fail right at the end. With a very large backup (tens of GB), Chrome's own safety check can still end the download with "Failed – System busy" even though the whole file was saved. It's left in your Downloads folder as `Unconfirmed ….crdownload`: rename it to end in `.shioridb` and it's a complete backup.
- Shiori Desktop no longer closes with an error when you import a backup, or move a browser library into it, that holds very large galleries.

## v1.1.1 — 2026-10-09

### Fixed

- A full library backup of any size now saves as one `.shioridb` file. It goes to your browser's downloads instead of a save dialog, because very large libraries (tens of GB) used to end with an empty `.shioridb` and a leftover `.crswap` file. Keep the tab open until Settings says the backup was downloaded. If an earlier export left you with that pair, the `.crswap` file is the complete backup: delete the empty `.shioridb` and rename the `.crswap` file to end in `.shioridb`.
- Shiori Desktop installed from a developer-mode build can check for updates again instead of reporting "No published versions on GitHub".

## v1.1.0 — 2026-10-08

### Added

- **Archiving** in Shiori Desktop: **Archive** on a gallery's or series' page packs it into one uncompressed ZIP or CBZ in your library folder, the same file its export would be, and Shiori reads it straight from there. **Settings → System → Archive galleries left alone** can do it by itself once a gallery hasn't been opened or changed for a day, a week or a month (off unless you choose), and **Archive format** picks ZIP or CBZ. Edits to an archived gallery, new pages and translations are added to the archive without writing the rest of it again; it's rewritten whole only when a change replaces much of it. A gallery open in the reader, or whose folder holds files you put there yourself, stays a folder.
- **Settings → Library → Gallery export**: export as ZIP or CBZ, or be asked each time, and choose whether to **Include translations**. The export question can **Remember my choice**. A CBZ also holds ComicInfo.xml so other comic readers show the gallery's details, and an export is named after its gallery.
- Drop a folder laid out like a Shiori export into Shiori and it imports like its ZIP, translations included. Dropping a whole Shiori Desktop library folder imports each gallery and series in it.
- Shiori Desktop: **Settings → Storage → Total Disk Writes** counts everything the library writes. Hover it to see the split by where it went (the library folder, this computer's app data, the files you saved) and by kind: pages, translations, gallery details, the library database, thumbnails.
- The disk-writes count also includes the files you save (exports, backups) and the temporary copies imports make.
- **Settings → Experimental → Overlay Scrollbars** (Chrome, Edge and other Chromium browsers): scrollbars that float over the page and shrink or hide when not in use.

### Changed

- Shiori Desktop keeps each gallery as a plain folder laid out exactly like its export: the pages in `images/`, translations and study layers next to them, its details in `metadata.json`. A series keeps its chapters together in one folder. A page is written to disk once and moved into place, and adding pages never writes the other pages again. Translations now live with the gallery in your library folder instead of on this computer's drive.
- Shiori Desktop writes a gallery's details when you change them, when a download, import or translation finishes, or when you leave a gallery you were reading, instead of on a timer; a save that changes nothing writes nothing. The library database writes about half as much for each page added.
- Shiori Desktop no longer keeps a browser cache, and imports without an extra temporary copy, so downloads and imports are written to disk once.
- Shiori Desktop no longer checks the whole library folder at every start; **Settings → System → Check the library folder** does that when you ask. Its own `.shiori` folder inside the library folder is hidden, and temporary folders it leaves there are cleaned up.
- Shiori Desktop finds its library again when the drive comes back under a different letter, or the library folder is moved or renamed.
- Shiori Desktop deletes a gallery's files outright instead of moving them to the Recycle Bin, and moves an Explorer window out of a folder before deleting or moving it.
- A page opened at Shiori Desktop's own address in your browser always uses the desktop library; while the app is closed, the page waits for it.
- Reader: dragging a page image out of the reader now needs Ctrl held as you start dragging.
- Upgrading from Shiori Desktop 1.0.13 or 1.0.14: your galleries are found again in your library folder on first start. Translations made in those versions aren't carried over.

### Fixed

- Galleries from different sites that happen to share a reference number are kept apart. If you use the browser extension, update it to this version as well: an older one can't add pages to this version of Shiori.
- Deleting a gallery while Explorer shows its folder no longer makes Explorer complain that the folder is gone, or crash.
- Exporting with translations turned off now leaves them out of a ZIP as well as a CBZ.
- Job progress shows in every window using the Shiori Desktop library, including a browser tab at the desktop app's address.
- Reader: a long jump in the strip view no longer stops partway while pages load.

## v1.0.14 — 2026-10-03

### Added

- Shiori Desktop: **Settings → System** has an **Updates** section. **Check for updates** shows a newer version as it downloads, and **Restart to update** installs it once it's ready.
- Shiori Desktop: **Developer mode** in **Settings → System** takes updates from builds made on your own computer (`npm run dev-update` in the desktop folder) instead of the published releases.

### Changed

- Shiori Desktop: **Settings → Desktop app** is now **Settings → System**.
- Shiori Desktop: the title bar and the taskbar show just the page's name ("Library", "Settings"), without "Shiori" before it.

## v1.0.13 — 2026-10-03

### Added

- **Shiori Desktop**, an optional Windows app that keeps your library as files on your computer. Each gallery is a .cbz file (or a .zip, or a folder of images) with its details inside, so other comic readers can open it too. Translations and covers are kept separately, so your files stay as they are. Galleries you move or rename outside the app are found again, one whose files are gone shows **Files missing** until they're back, and archives or image folders you put in the library folder yourself join the library.
- In Shiori Desktop, the title bar has back and forward buttons, closing the window keeps Shiori running in the tray (you can turn this off), and quitting while an import or translation is running asks whether to wait for it, stop it, or keep Shiori open. Its own settings (library folder, file format, port, connected sites) are in **Settings → Desktop app**, and full or metadata backups can be restored in it.
- Use your Shiori Desktop library from the website: **Settings → Storage → Library location → Use Shiori Desktop…**. Shiori Desktop asks whether to allow the site, then Shiori offers to move the galleries this browser holds. An interrupted move carries on where it stopped, and this browser keeps its copies until you delete them. **Settings → Desktop app → Connected sites** lists the sites you allowed, each with **Disconnect**.
- When Shiori Desktop isn't running, the site asks you to open it or to continue in this browser for now; once it's back, Shiori offers to move what you saved meanwhile and switch back. If your browser asks to let the site connect to apps on this device, allow it; if it's blocked, Shiori tells you where to allow it.
- Volumes: a series lists its volumes apart from its chapters, with a switch between chapters and volumes on the series page that is remembered, and the reader reads volumes one after another like chapters.
- Chapters are labelled with their own numbers, decimals included ("Ch. 23.5"), and a series counts its chapters and extras separately ("125 chapters · 13 extras").
- A series card shows the progress while its chapter details are being fetched.

### Fixed

- A gallery no longer loses a page from its count, or disappears from the library, when pages arrive while its count is being updated; a series no longer ends up a page short; and sizes stay current after every change.
- A chapter with no pages saved yet now opens in the reader, and loads when it can be downloaded, instead of being skipped.
- Deleting a series while its chapter details were still being fetched no longer brings its chapters back.
- Re-downloading a gallery replaces its pages in place, so an interrupted re-download never leaves it with fewer pages.
- Exporting a series as a zip keeps each chapter's number.
- Reader: a page that is still loading no longer shows the browser's broken-image icon, and scrolling page by page in the strip view glides smoothly and keeps up with a fast mouse wheel in every browser.
- Library cards no longer jitter when you hover them while a series is being updated.
- One update notice per new version, without repeated notices after an update is published.
- The Firefox download in **Settings → Extension** now installs without Firefox blocking it.

## v1.0.12 — 2026-10-01

### Added

- Settings → Extension now offers the download that fits your browser. Firefox gets its own version, signed by Mozilla, that stays installed: after **Download**, choose **Continue to Installation**, then **Add**. Other browsers get the same download as before.

## v1.0.11 — 2026-10-01

### Added

- Import more than archives. Pick or drop PDFs and images (JPG, PNG, WebP, GIF, AVIF), or drag in whole folders. Images dropped together become one gallery; a folder becomes one gallery named after it, its subfolders included, and any archives or PDFs inside it become galleries of their own. Each PDF page becomes one page, drawn at the size of the scan inside it and stored without further loss of quality. AVIF images inside .cbz and .zip archives import too.
- Favorites: click the heart on a card, or **Add to favorites** on a gallery's page, and search `favorite:"yes"` to see them. Favoriting doesn't move a gallery in "Last Updated".
- Galleries can now have a category (manga, doujinshi, …) and a rating (safe, suggestive, erotica, pornographic). **Settings → Library upgrades → Category and rating** fills them in for your existing galleries from the source details they already have. Nothing is downloaded, and galleries keep their place in "Last Updated".
- Filter the library by category and rating with the new **Filter** button: click an option to show only it, click again to hide it, and once more to reset. Your filter is remembered.
- Add, change or remove a gallery's tags. As you type, the tags already in your library are suggested, most used first; category and rating are picked from a list.
- The search box suggests filters and tags as you type, and shows each finished filter as a block. Hold Alt and click a card's heart, translate button or source to search for galleries like it.
- Reader: navigation direction and page direction are now separate settings, and **Cover offset** adds a blank page before each chapter's first page in double-page view, so the cover sits alone.
- Settings: choose whether the top bar shows the storage totals, and whether cards show their category as the first tag.
- Hovering the image total in the top bar lists your images by page resolution.

### Changed

- Every confirmation and message now opens in Shiori's own dialog instead of the browser's. Clearing the library or resetting everything asks twice.
- Shiori looks the same everywhere: one set of colours, buttons, dialogs and tooltips on every page, and less motion when your system asks for it.
- The page thumbnails on a gallery's page appear much faster.
- Reader: the page and its translation now change together when you turn a page, so the original no longer flashes underneath and the text no longer jumps.
- Merging galleries into a series keeps one category, the first chapter's, and the highest rating, instead of adding them all up.
- The **Upload** button is now called **Import**.

### Fixed

- A series stays a favorite when its first chapter changes, whether you reorder the chapters or remove the first one.
- Galleries with AVIF pages show every page on the gallery's page, use their first page as the cover, and keep all their pages when exported and imported again.
- Restoring a full backup in another browser now lets Shiori run its one-time repairs on the restored library, instead of skipping them.

## v1.0.10 — 2026-09-28

### Changed

- New translation defaults: Hayai for text recognition, DeepSeek for translation and the shiori renderer, with larger text detection and inpainting sizes and a wider cleanup area around the text. Study data now saves text, and translation snapshots are off. Updating to this version applies these defaults once to your existing settings; your server, target language and other choices are kept.
- The target language now sits in the Config card of Settings → Translation, right below the pipeline. The separate Language and model card is gone.
- Hovering a gallery's size, or the storage total, now lists original pages and other data on separate lines. The page-size tooltip spells out "average".

### Fixed

- Web addresses no longer look like they are missing a slash. The interface font joined some character pairs into a single symbol, so "https://" could show as "https: /".

## v1.0.9 — 2026-09-27

### Added

- Translating a gallery again only redoes what changed. With **Save translation snapshots** on (Settings → Translation), each page keeps what every translation step produced, so switching the renderer, for example, re-runs just that last step instead of the whole page.
- **Re-run from…**: right-click a translated gallery's card to redo every page from one step onward (text detection, text recognition, translation, inpainting or rendering), reusing the steps before it.
- **Page properties**: press I in the reader, or use the page's new right-click menu, to see everything stored for a page: its images and how each step of its translation was made.
- **Send feedback** on a translated page from the reader: mark what went wrong, add a note, and send it for review or export it as a ZIP.
- Library cards show a gallery's average page size, and its size split into original pages and translations.
- A notice tells you when a new version of Shiori is ready, and updating applies it to every open tab at once.

### Changed

- Settings → Translation now offers exactly what your translation server can run: its models, options and languages, with the rest under **Advanced settings…**.
- Shiori now stores each image once, so changing a gallery no longer rewrites its pages. Existing libraries get a one-time choice: convert gradually as galleries change, or all at once.

## v1.0.8 — 2026-08-29

### Fixed

- Updates now take effect straight away. The offline copy of the app was tied to the version number shown in Settings → About, so anything shipped between releases could leave a browser running a mix of old and new code until the next version bump.
- Series covers no longer get replaced by a chapter's cover. When a card turned into a series while its cover was still being prepared, the older request could finish last and overwrite the series cover with the wrong image. Both covers are now kept apart and a late one is discarded.
- Series with very long chapter lists are no longer rejected. Anything past 500 chapters failed to save at all, so the longest-running series never made it into the library.

## v1.0.7 — 2026-08-24

### Added

- Settings has a new Extension section offering the browser extension for download whenever one isn't connected. It steps aside on its own once the extension is installed and takes the section over.

### Fixed

- Furigana now appears on galleries whose source never labelled a language. The readings had been captured during translation all along, but were only ever shown when the gallery carried a Japanese language tag — so galleries without one silently lost them.
- Reader: holding the mouse button and scrolling now turns exactly one page per click of the wheel. At higher browser zoom or display scaling it took two clicks to move a single page, because one click of the wheel covers less distance the further in you are zoomed.
- Reader: holding the mouse button and scrolling now also works with the pointer near the very top of the page. The invisible strip that slides the header back into view was swallowing the gesture, so it did nothing at all in that band.

## v1.0.6 — 2026-07-30

### Added

- Full backups now carry your settings. A `.shioridb` backup includes your translation server configuration, app language, and reader preferences, so restoring it on another browser or machine brings back a ready-to-use Shiori instead of a factory-fresh one.
- Settings → Danger Zone now offers **Factory Reset** next to Clear All. Clear All empties the library along with any queued jobs and half-finished imports but keeps your preferences; Factory Reset additionally erases every setting, including your translation server details.

### Changed

- Progress and error messages now follow your chosen language everywhere. Imports, downloads, and translations previously reported some of their status in English whatever the setting, and several newer screens had no translations outside English.
- Choosing a different target language for a gallery you've already translated now translates it again into the new language, instead of relabelling the translation you already had.
- A gallery counts as translated only once every page has succeeded. Galleries where some pages failed now show as partially translated, so you can run them again to fill in the rest.
- Translated pages take noticeably less storage space.
- Series pages open immediately: the chapter list appears straight away and chapter thumbnails fill in as they are ready, instead of the page waiting for the whole series first.
- The interface font ships with the app, so it looks right offline and on the very first load.

## v1.0.5 — 2026-07-14

### Added

- Reader: a new settings panel (the gear in the top bar) gathers the reading options in one place — page mode, reading direction, where the progress bar sits, how pages fit the screen, the gap between pages, and a zoom control. Your choices are remembered.
- Reader: right-to-left reading direction, for manga read that way — it flips the page-turn taps and arrows and reverses the double-page spread.
- Reader: the progress bar can now be placed on any edge of the screen (or hidden), and shows a slim segment per page that fills in as you read and marks which pages are already downloaded.
- Series pages: every chapter now has its own Translate button with a live progress bar, and Shift+click reverts a translated chapter to the original. The button is hidden while the translation server is unreachable.

### Changed

- Series pages now show download, replace, and translation progress right on the chapter row, and the progress keeps going if you reload the page mid-job.
- Page counts, image counts, and file sizes across the app now follow your language's number formatting.
- Study mode: vertical Japanese text now stands single letters, numbers, and symbols upright while leaving words sideways, and source-text detection recognizes Chinese (including simplified and traditional) as well as Japanese, for the correct character shapes.
- Reader: when the header is unpinned it now tucks fully out of the way for a cleaner full-screen page, sliding back when you move the pointer to the top edge or scroll up.

## v1.0.4 — 2026-07-09

### Added

- Series can now carry their own cover, shown on the library card and the series page. Covers are included in gallery/series exports and backups, and restored on import.
- Gallery cards show each source site's own icon next to the gallery id. Icons are stored inside Shiori, so they keep working offline; the id itself now links straight to the gallery's source page.
- New "Gallery cards" settings: choose when the card quick-action buttons appear (on hover, always, or hidden), and whether to hide the language flag that matches the app's own language.
- Series pages gained per-chapter download and replace buttons (Shift+click a chapter's download to replace it from a CBZ, Shift+click remove for a quick delete), and the page updates just the affected chapter row while downloads run instead of repainting everything.
- The download button on a series card fetches every chapter that's missing pages; if the whole series is already downloaded it offers a full re-download.
- A standalone gallery's title can now be edited from its overview page, just like a series title.
- Shift+click a series' export button to save a metadata-only bundle of all its chapters.
- Reader: new fit-to-page controls — Shift+E fits the page width, Shift+Q fits the page height, and the fit persists as you turn pages. + / − fine-tune the fitted size, and Ctrl+0 resets it.
- Reader: press N to toggle the pinned header, hold the left mouse button and scroll the wheel to flip pages, and Escape now also opens the keyboard-shortcuts help when nothing needs dismissing.
- Series read in single/double page mode now show the chapter navigation pill above the first page and below the last page, matching the scroll strip.

### Changed

- A series' tags are now kept separately from each chapter's own tags: merging galleries into a series builds the series' tag list without touching the chapters, and adding or removing a tag on a series card edits the series list only.
- Importing a series export now removes chapters that are no longer part of the imported series, so a shorter re-import doesn't leave hidden leftovers behind.
- Backups now include the source-site icons and series covers (older backups still import fine).

### Fixed

- Series whose first chapter has no downloaded pages now show their cover on the library card instead of an empty box.
- The source-site icon button shows a link icon until the site's own icon is available, instead of an empty square.
- Safe mode no longer leaves the real source address reachable through a card's id link while it's active.
- Series covers that couldn't be fetched while offline are retried later instead of staying stuck on the chapter cover until a reload.
- Restoring a large backup no longer floods open pages with per-cover refreshes mid-import.
- The reader's page slider no longer swallows keyboard shortcuts after you've used it, and its handle now shows the accent color in Firefox.

## v1.0.3 — 2026-07-03

### Added

- Settings now has a side navigation with clear sections — Library, Reader, Translation, and Storage — instead of one long page. Your existing settings are unchanged, just reorganized.
- New Translation setting "Study mode generation": choose what a translation stores for Study mode — Off (fastest), Text only (each bubble's original and translated text), or Text and image (the full bubble layers, as before). New translations default to Off.
- New Reader setting "Study mode display": show revealed bubbles as the exact translated image, or as selectable text you can copy. Pages that only have text data show text automatically.
- Study bubbles shown as text now use the same comic-lettering font as the translated pages, sized and cased to match the typeset image.

### Changed

- Whole-gallery translation is substantially faster — roughly half the time it took before on the same settings — and the server now balances several translation requests fairly instead of making everyone wait for the first one to finish.
- Study bubbles are pixel-perfect again: revealed bubbles no longer crop off parts of the lettering, and text from one bubble no longer bleeds into a neighbouring one. Revealing every bubble on a page now reproduces the translated page exactly.

### Fixed

- Stopping a translation now ends it cleanly everywhere — previously a cancelled translation could quietly restart itself from the beginning.
- Pressing Escape in Study mode now properly hides the revealed bubbles.

## v1.0.2 — 2026-06-17

### Changed

- Cleaner web addresses: the library now opens at the site root and the other pages drop the `/app/` from their links (`…/settings`, `…/reader`). Any old `…/app/…` bookmarks should be updated.
- Gallery titles now follow your app language — when the app is set to Japanese a gallery's Japanese title shows; otherwise titles fall back to English.
- A card's language flags now cover every language a gallery is in, not just one. The flag for your own app language is hidden, and the generic "translated" marker no longer hides a gallery's real languages.

### Added

- Adding a language to a gallery now offers a dropdown of the supported languages and their flags, instead of typing it by hand.

## v1.0.1 — 2026-06-14

### Added

- The whole app now speaks 12 languages — pick yours under Settings → Language: English, 日本語, Deutsch, Français, 简体中文, 繁體中文, 한국어, Español, Português, Русский, Tiếng Việt, and Bahasa Indonesia.
- Every library card shows a flag for its language — click it to filter your library to that language, just like clicking a tag. Galleries you translate now carry the flag of the language you translated them into.
- Add your own tags to any gallery right from its card, and `Shift`+click a tag to remove it.
- Reader: zoom pages in and out with `+` / `−`, and scroll with `W` / `S`.

### Fixed

- Reader: a pinned header now always keeps the page fully below it, even as you scroll.
- Tooltips follow your cursor smoothly and no longer get clipped at the edge of the screen.
- When the library toolbar shrinks, the upload button stays in reach and the stats sit neatly on one row.
- Card action buttons no longer flicker or stick while you hold `Shift`.

## v1.0.0 — 2026-06-12

First release of Shiori as a standalone app. Your library lives entirely in your browser — no server, no account — and works offline as an installable PWA.

### Library

- Grid of all your galleries with cover thumbnails, titles, page counts, sizes, and tags
- Search by ID, title, or tags — type several words to combine them, or use `tag:"name"` / `artist:"name"` to filter a specific tag type; click any tag on a card to add it to the search
- Sort by most recent, last updated, largest, most pages, or gallery ID
- Pages of 30 galleries with quick pagination, including keyboard paging with `←` / `→`
- Live progress bars on every card — downloads, imports, and translations update in real time, in every open tab
- Safe mode: one click blurs covers and scrambles titles and tags for screen-sharing
- Quick actions on each card: read, download, translate, open on source site, export, delete — hold `Shift` to reveal each button's alternate action

### Reader

- Three view modes: scroll strip, single page, and double page — switch with `1` / `2` / `3` or the toolbar
- Pages appear instantly and load outward from where you are, so jumping anywhere is fast
- Thumbnail strip: drag to swipe through it, `Shift`+drag to scrub the page, click to jump, and drag its top edge to resize
- Page scrubber, page counter, and full keyboard navigation (`?` shows all shortcuts)
- Remembers your view mode, thumbnail state, and strip height between sessions
- Galleries with a stored translation open in translated view, with a one-click toggle back to the originals

### Importing & exporting

- Drop `.cbz` / `.zip` files anywhere on the library (or use the Upload button) — several at once is fine, each shows its own progress
- Imports keep running even if you close the tab
- Export any gallery as a `.cbz` with its metadata bundled — re-importing restores everything; `Shift`+click exports just the metadata
- Backups: a small metadata-only file (`.shi`) or your full library including images (`.shioridb`), restorable on any machine

### Translation

- Connect a translation server and translate whole galleries in one click
- Translated pages are stored next to the originals — nothing is overwritten, and you can revert at any time
- A full settings panel covers engines, languages, text detection, inpainting quality, and typesetting, with sensible presets

### Settings

- About panel with this changelog
- Lifetime disk-write counter
- Clear-all with double confirmation
