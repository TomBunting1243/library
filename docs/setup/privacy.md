# Network requests and storage

Library stores title notes, reviews and activity in your Obsidian vault. At startup, Library builds a local index of Markdown paths and cached properties, including notes outside your collections. It uses your selected folders to find titles. Catalog searches and some parts of the interface can contact outside services, including when you open a note or browse covers.

## Requests that can run automatically

| Trigger | What can leave the device |
| --- | --- |
| **Check for new TV episodes** is on | Library can send show IDs from the selected TV folder, the TMDB key and the language code `en-US` to TMDB. It calculates watched counts from local notes. |
| **More like this** approaches the visible part of a title note | Library can request related films or shows from TMDB, or similar games from IGDB, using the current title’s ID. |
| A cover, poster, banner or screenshot appears | Library can request supported image URLs from TMDB, IGDB, Open Library or Apple’s artwork servers. This can happen in local search results. Unsupported remote artwork can leave a blank image or placeholder. |
| A Wikipedia section opens, including one restored to its previous open state | Library can request an article match and text. The request can include a title, filename, year, type of media or provider ID. |
| You type in a catalog search or a playlist’s online title picker | Matching services can receive the search text before you select a result. The playlist picker for movies, books and games can start an online lookup after two characters, even if the vault already contains matches. |

**Check for new TV episodes** starts off, even with a saved TMDB key. Turn it on under **Settings → Library → Metadata services**. The choice can sync with your vault settings. Each device needs a usable TMDB key and access to the selected TV folder.

When a check is due, Library first tries about 20 seconds after the workspace opens or you enable the switch. It checks again hourly until it completes that day’s check. Library checks shows with a positive TMDB ID and a status of **Watching**, **Queue**, **Backlog** or **Completed**. **Airing Status** must be blank, **Returning Series**, **In Production** or **Planned**. If the property is blank, Library skips shows it already knows have ended or been canceled. Turn the switch off to stop future checks. A request already sent can still finish.

Closing Add before saving a title leaves the title unsaved. It cannot recall searches or image requests already sent. A theater note you created separately stays in the vault.

To avoid an article request when you open a note, leave **From Wikipedia** collapsed. To hide the section for that title, choose [No Wikipedia article](../import/updates.md#from-wikipedia).

## Requests by feature

| Feature | Service and data |
| --- | --- |
| **Add movie**, **Add TV**, **Update info…**, release sync, images | TMDB API requests include your key in the URL and can include search terms, filters, IDs or dates. |
| **New person** → **Search TMDB** | TMDB receives the name you enter. Choosing a match can request details for that person. |
| **Add book**, book lists, playlists and **Update info…** | Open Library can receive a title, author, search filters, ISBN or work or edition ID. Opening an update can start a lookup with the identifiers or title and author already in the note. **Find edition by ISBN…** can send the ISBN and request the edition record before you select **Save**. |
| Book covers | Library can send a work or edition ID to Open Library or search by title and author. Images can load from `covers.openlibrary.org`. |
| **Add game** and game matching | Twitch receives the linked client ID and secret to issue an access token. IGDB receives the app’s ID, the token and a query such as a title, game ID or platform filter. |
| Paste a catalog URL | Library normally extracts an ID to look up. For a Letterboxd film link, it can fetch the linked page to find the TMDB ID. **Add book** can request a Goodreads page. It searches the configured catalog for a title from that page or asks Open Library for an ISBN. Review the results before adding one. |
| **Add from a list…** | Matching can send individual titles, years and identifiers to the corresponding catalogs. Review the list before starting a search. |
| **From Wikipedia** | For movies and TV, Library can send the title’s TMDB ID to TMDB and a returned Wikidata ID to Wikidata. For games it can send the game ID to IGDB to look for a Wikipedia link. English Wikipedia receives the article title when fetching text. An article search can include the title, year and media type. A missing title or an alternate match can use the filename. |
| **Watched on** → **Theater** → **Add theater…**, then **Search** or Enter | OpenStreetMap’s Nominatim service receives the place name. Overpass may receive the resulting coordinates to look for nearby theaters. Typing alone keeps the query local. |
| Open a site link in the [Add preview](../import/add.md#select-and-preview) or on a title note | Your browser sends the selected site a request for the title page or a search using the title. A title page URL can contain a catalog ID. |

Library makes Open Library catalog requests without a book account, API key or contact email. Open Library can still see the request and your network address. [The catalog request limit](services.md#books) applies to metadata lookups. Cover images load separately.

When you link your own Google Books key, title searches send the query and supported filters to Google. Selecting an edition or pasting its Google Books link can send its volume ID. The API key travels in a request header, not in note links. Library does not save Google search responses in its persistent metadata cache. An accepted note stores bibliographic facts, the volume ID and a link, not Google’s cover or description.

Open Library remains available without a key. A temporary Google failure can send the same discovery query to Open Library; a rejected key or empty result requires your choice first. Opening a saved link in a browser contacts that site.

For a book linked to Google Books, **Update info…** requests only the saved volume ID using your linked key. It doesn’t send your note text, title, author or ISBN to Google or run an Open Library search if the lookup fails. You review edition details before saving them. Library doesn’t save Google’s description or cover to your vault during this update.

**Markdown only for new media notes**, **Plain view for media notes** and **No animations** each change a specific part of the plugin. None is an offline mode. To work without external requests, disconnect the device from the network before opening the vault. A remote image referenced in ordinary Markdown can also load through Obsidian itself.

## Where data is kept

| Location | Contents |
| --- | --- |
| Vault files | Title and index notes, properties, personal writing, playlists, any saved image files and any Bases or Markdown you create. Vault sync and backups can include them. |
| Plugin settings | Collection paths, templates and other vault preferences in `.obsidian/plugins/jack-library/data.json`, unless you use a different configuration folder. |
| Obsidian local storage | Per-device choices such as appearance, motion, recent searches, saved searches, links to secrets and the TV airing snapshot. If an older saved-search file exists, Library can read it. The first edit saves a local copy and leaves that file unchanged. See [Saved searches](../search/saved.md). |
| Obsidian secrets | Obsidian manages your TMDB API key, optional Google Books API key, IGDB client ID and IGDB client secret. See **Settings → Library → Metadata services → Where keys are kept** on each device. If encryption is unavailable, keys can be held in memory only. |
| Local caches | Metadata responses, article text and thumbnails. Reopening a note can reuse these even when the network is unavailable. |

When you [link a key](services.md#link-a-key-in-obsidian), Library saves only the secret ID for that link in this vault on this device. The link takes effect immediately. **Unlink** stops Library from using the key for that row here and leaves the secret in Obsidian. A previously saved key can appear as **Using a saved key on this device**. You can unlink it the same way.

After you save a movie viewing with **Watched on** set to **Service or format**, Library remembers the name in this vault on this device. **Name** shows up to three matching suggestions. **Undo** leaves the suggestion available. Use **×** beside a name to forget it without changing any viewing history.

Under **Theater**, choosing **Create theater** saves a separate note at the displayed path. Canceling or undoing the viewing leaves that note in place.

If you share a vault, inspect the notes and attachments as well as the plugin configuration. A property can contain an image URL, a search can contain a person’s name and a review can appear in an annual recap.

## Cache lifetime

**Settings → Library → Metadata services → Metadata cache** controls how long Library can reuse a provider response. The default is **24 hours**. The range is **1–72 hours**.

| Cache | Retention behavior |
| --- | --- |
| Metadata | Up to 512 entries by default. Library checks freshness when reading a value and removes older entries as it writes new ones. A shorter reuse interval does not schedule deletion. |
| Wikipedia | Separate cache of up to 256 articles. Text can be reused for 365 days. Refresh an article to request current text. |
| Thumbnails | The cache can include a local path or remote URL and a resized image. There is no fixed lifetime. |
| Pasted Goodreads links | Library can reuse the title or ISBN inferred from a Goodreads page for 30 days. |
| Theater searches | Results for up to 12 searches for five minutes in the current session. |

Deleting a note or unlinking a key leaves cached data behind. The metadata and article caches can be shared by vaults using the same application storage. Treat separate vaults as separate sets of documents, with possible overlap in cached responses.

## Before sharing a diagnostic report

Remove keys, tokens, request headers, full request URLs, private folder names, review text and screenshots that show personal information. A request URL can contain an API key. Unlinking a key does not revoke it at the provider. If a key has been exposed, revoke or replace it at the provider and update each device.

[Metadata services](services.md) · [Library settings](../reference/settings.md) · [Troubleshooting](../help/troubleshooting.md)
