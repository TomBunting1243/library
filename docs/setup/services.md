# Metadata services

Movies and TV share one TMDB key. Games need two values from the same Twitch app. Books use Open Library without a key. Link your own Google Books key to search Google Books first.

Guided setup shows only the keys for the collections you chose. In a Books-only collection, the Google Books key is optional. To review all services later, open **Settings → Library → Metadata services**.

![Metadata services in Settings with storage information, Link buttons for TMDB and IGDB, and key-free access to Open Library and Wikipedia](../images/services-list.png)

| What you want to look up | What to link | How to check it |
| --- | --- | --- |
| Movies, TV shows, seasons, episodes and artwork | [TMDB API key](#movies-and-tv) | Run **Library: Add movie** and search **TMDB** for `Little Women`. Look for the 2019 release. |
| Books and editions | [Open Library or Google Books](#books) · Google Books needs your own key | Run **Library: Add book** and enter a title, author or ISBN. |
| Games, platforms and screenshots | Both [IGDB values](#games) from one Twitch application | Run **Library: Add game**. On **IGDB**, enter `A Short Hike`. |
| Article text | No key for Wikipedia or Wikidata | Open **From Wikipedia** on a supported note. |

**Library: Search** looks through the notes you already have. Use the **Add** commands above to check a catalog connection. You can close the results without creating a note.

## Link a key in Obsidian

In setup, **How to get API keys** opens the built-in guide. Use **Back** to return to the service list. You can leave all keys unlinked. Select **Continue** after folder setup or **Done** if you opened the service list directly.

Links take effect immediately, even if you close setup or go back. Library saves the secret ID for this vault on this device. Obsidian manages the secret itself. Check the links on each device.

**Using a saved key on this device** means Library found an existing value in Obsidian. You can keep using it, choose a replacement or [unlink it](#change-or-unlink-a-key).

1. Find the service row and select **Link…**. If you already saved the correct secret in Obsidian, select it.
2. For a new secret, open **Add secret**. In **ID**, enter a local name such as `library-tmdb`. Use lowercase letters, numbers and dashes. In **Secret**, paste the value from the provider. Save it and select that secret for the row if prompted.
3. Check the status below the service name. A linked value can still be invalid or expired. Try a new catalog search to check whether the service accepts the key. Cached results can appear without a new request. In **Settings → Library → Metadata services**, **Metadata cache** sets how long this device can reuse results. The default is [24 hours](privacy.md#cache-lifetime).

![Obsidian’s Add secret dialog with separate ID and Secret fields and a Save button](../images/services-secret.png)

An **ID** in this dialog is a label you choose. For an **IGDB client ID**, the value supplied by Twitch still goes in **Secret**. Use a different local label for each value.

**Where keys are kept** describes the storage Obsidian reports on this device. Keep keys out of notes, screenshots and issue reports.

| Status | What it means |
| --- | --- |
| **in keychain** | Obsidian keeps the key in the encrypted keychain. |
| **in memory only** | Encryption is unavailable. You may need to enter the key again after restarting Obsidian. |
| **set** | Obsidian returned a value without reporting how it stores keys. |

## Movies and TV

1. Sign in to [TMDB](https://www.themoviedb.org/settings/api) and open **Settings → API**. Request a key if you don’t have one. Complete the application and review TMDB’s terms. [TMDB’s account instructions](https://developer.themoviedb.org/docs/getting-started) cover registration.
2. Copy the **API Key** for version 3. Library sends the key to TMDB in the `api_key` parameter of the request URL. The separate **API Read Access Token** is for [bearer authentication](https://developer.themoviedb.org/docs/authentication-application) and won’t work in this field.
3. Link that value to **TMDB API key** in Library. The same key covers movies and TV.

To request a daily episode check, select a [TV folder](folders.md#choose-a-folder), link TMDB and turn on **Settings → Library → Metadata services → Check for new TV episodes**. The switch starts off. Linking a key leaves it off. The switch can sync with your vault settings. Each device needs its own key link. See [what the check sends](privacy.md#requests-that-can-run-automatically).

A TMDB match gives Library a provider ID. Keep that ID in the note for later [metadata updates](../import/updates.md) and [artwork selection](../import/artwork.md).

## Ratings and box office

**Add movie** and **Update info…** use TMDB. A movie can include a TMDB rating, budget and worldwide gross when TMDB supplies them. These actions leave saved `Rotten Tomatoes` scores in place and don’t fetch a new score. A missing score is different from zero in [search filters](../search/syntax.md#movies).

Library’s public scripting API runs supported Add and navigation commands. It doesn’t provide a ratings lookup or direct access to catalog services.

## Books

**Without a Google key:** [Open Library](https://openlibrary.org/dev/docs/api/search) handles title and author searches. An ISBN or Open Library link looks up that edition or work directly.

**With a Google key:** Enable the Books API in your Google Cloud project, create an API key and restrict it to the Books API. Follow [Google’s setup instructions](https://developers.google.com/books/docs/v1/using), then link the key under **Google Books API key** in Obsidian. An old key from a previous Library version must be linked again; Library does not read the retired slot. Unlink the key to return to Open Library.

A title search starts with Google Books. If Google is rate-limited or temporarily unavailable, Library tries Open Library once. An empty result, invalid key or response Library cannot verify does not start a second search. Choose **Search Open Library** to try it yourself. Pasting a Google Books volume link never falls back to a different edition.

Library starts at most **one Open Library catalog request per second**. See [Open Library’s API guidance](https://openlibrary.org/developers/api). Add, playlist searches, pasted lists and updates share that limit within the plugin. A single title can need several requests. Cached results can appear immediately.

- For a **work**, search for `Piranesi Susanna Clarke` in [Add book](../import/add.md#add-book). Check the author and first publication year.
- For an **edition**, enter the ISBN printed on your copy or paste its Open Library edition link. Check the publisher, publication date and page count when available.

To match a book already in your vault, open the note and select [Update info…](../import/updates.md#book-editions). For a saved work without an edition or ISBN, choose **Find edition by ISBN…**.

## Games

[IGDB](https://api-docs.igdb.com/) uses a Twitch application for authentication. Library sends the client ID and client secret to Twitch for an access token. IGDB receives the token and client ID with game requests. Library can reuse the token until it needs to renew it.

1. Sign in to Twitch, verify your email and enable two-factor authentication. Open [Twitch Developer Console → Applications](https://dev.twitch.tv/console/apps).
2. Select **Register Your Application**. Enter an application name and a category. For **OAuth Redirect URLs**, add `http://localhost` and choose **Confidential** for the client type so the application can issue a secret.
3. Open **Manage** for that application. Copy the **Client ID**. If you need a new **Client Secret**, choose **New Secret** and save the value securely. This invalidates the previous secret. Update it on every device that uses it. [Twitch’s registration instructions](https://dev.twitch.tv/docs/authentication/register-app/) explain which values you can retrieve later.
4. In Library, select **Link…** beside **IGDB client ID**, then **IGDB client secret**. Store each value under its own ID, for example `library-igdb-id` and `library-igdb-secret`.

## Change or unlink a key

Use the picker on the service row to select a different secret. **Unlink** disconnects that row in this vault on this device. You can also unlink a row marked **Using a saved key on this device**. The secret stays in Obsidian. Other links and devices keep their own settings. If a value has been exposed, revoke or replace it at the provider and update each device.

| What you see | Check |
| --- | --- |
| **not set** | Reopen the picker and select a saved secret with a value. Check both IGDB rows for Games. |
| **Couldn’t check the key** | Reopen **Settings → Library** and check the link. |
| **Couldn’t confirm the change** | Reopen Settings and check the saved selection before retrying. |
| A key appears set, but the catalog rejects it | Confirm the key type, activation and service limits. For Games, check that both values belong to the same Twitch application. |
| Previously saved information still appears after unlinking | Stored properties and downloaded images remain in the vault. Unlinking leaves [local caches](privacy.md#cache-lifetime) in place. |
| **Obsidian can’t open its key controls** | Update Obsidian, then reopen **Settings → Library**. You can still turn off daily TV checks, adjust the cache and use Open Library and Wikipedia. |

[Add media](../import/add.md) · [Network requests and storage](privacy.md) · [Settings](../reference/settings.md)
