# Linkup

Linkup is a real-time chat app for college students. You sign up, set up a short profile, find people who share your interests, send them a friend request, and chat live once they accept.

Built by the SRM Insider recruits team, December 2026.

**Live site:** https://linkup-teal-delta.vercel.app

## Features

1. **Sign up or log in** with email and password, or with Google.
2. **Onboarding** (first login only): 4 quick steps to add your photo, username, hobbies, favourite movie and song, and a short bio.
3. **Discover**: browse real users, sorted by how many hobbies you share. Search by name or hobby, filter by interest, and send a friend request from each card.
4. **Friend requests**: accept or decline requests you receive, and cancel the ones you sent. Both people see changes live, without refreshing.
5. **Chat**: message your friends in real time. New messages appear in under a second, and your history is saved. You see three dots while your friend is typing.
6. **Group chats**: make a group with 2 or more friends, add more people later, or leave. Only members can see a group. (Needs `database/group-chat.sql`.)
7. **Notifications**: turn on the bell for browser notifications about new messages and friend requests. While you're on another Linkup page, a small pop-up shows them instead.
8. **Profile**: view anyone's profile and edit your own, including your photo.
9. **Fast reloads**: each page shows what it showed last time straight away, then updates from the server.

## Tech stack

| Layer | What we use |
|---|---|
| Frontend | Plain HTML, CSS and JavaScript (ES modules). No framework, no build step. |
| Design | Google Stitch, turned into shared design tokens in `css/global.css` |
| Auth | Supabase Auth: email and password, and Google OAuth |
| Database | Supabase Postgres, protected by Row Level Security |
| Live updates | Supabase Realtime (Postgres changes over a WebSocket) |
| Photos | Supabase Storage, `avatars` bucket |
| Typing dots | Supabase Realtime broadcast (nothing stored) |
| Notifications | Web Notifications API through a small service worker (`sw.js`) |
| Icons | Material Symbols (only the icons we use), Google Fonts (Inter, Space Grotesk) |
| Hosting | Vercel, serving the files as a static site |

## Architecture

Linkup has no server of its own. Vercel serves the static files, and each page talks directly to Supabase from the browser using the `supabase-js` library. Security does not depend on the browser: every request is checked in the database by Row Level Security rules, so a user can only read and change what they are allowed to.

```mermaid
flowchart LR
    U(["Student's browser"])

    subgraph V["Vercel (static hosting)"]
        P["HTML pages<br/>CSS<br/>JS modules"]
    end

    subgraph S["Supabase"]
        A["Auth<br/>email + Google"]
        D[("Postgres<br/>profiles · friend_requests · messages<br/>+ Row Level Security")]
        R["Realtime<br/>live changes"]
        ST["Storage<br/>avatars bucket"]
    end

    G["Google sign-in"]

    U -- "loads pages" --> V
    U -- "supabase-js (HTTPS)" --> A
    U -- "read / write data" --> D
    U -- "WebSocket" --> R
    U -- "upload photo" --> ST
    A <--> G
    D -- "row changes" --> R
```

### Code structure

Every page has its own HTML, CSS and JS file. Shared code lives in a few modules that the pages import:

| Shared file | What it does | Used by |
|---|---|---|
| `js/supabase.js` | Creates the one Supabase client every page uses | Every page except legal (directly or through the files below) |
| `js/guard.js` | Checks the login and redirects (see below) | Landing, auth, onboarding, requests, profile |
| `js/app-shell.js` | Runs the guard and mounts the navbar | Discover, chat |
| `components/navbar.js` | Top bar, mobile tab bar, request badge, Log out | Discover, requests, chat, profile |
| `components/footer.js` | Footer with About, Privacy and Terms links | Landing, auth, requests, legal |
| `css/global.css` | Colours, fonts, spacing, buttons, cards, chips | All pages |

## How it works

### 1. Logging in and routing

Every page except the legal page loads `guard.js`. Before anything is shown, the guard checks who you are and sends you to the right place:

```mermaid
flowchart TD
    Start(["Open any page"]) --> S{"Logged in?"}
    S -- No --> PUB{"Landing or<br/>login page?"}
    PUB -- Yes --> Stay1["Stay on the page"]
    PUB -- No --> Auth["Go to login page"]
    S -- Yes --> OB{"Finished<br/>onboarding?"}
    OB -- No --> Onb["Go to onboarding"]
    OB -- Yes --> W{"On landing, login<br/>or onboarding?"}
    W -- Yes --> Disc["Go to Discover"]
    W -- No --> Stay2["Show the page"]
```

- **Email login** uses `signInWithPassword`; **sign-up** uses `signUp` and saves your full name.
- **Google login** sends you to Google, then back to `pages/auth.html` with a session in the address. `supabase-js` reads the session, removes it from the address, and the guard routes you on.
- When an account is created, a database trigger (`handle_new_user`) automatically creates your `profiles` row, with `onboarded = false`.

### 2. Onboarding

Four steps: photo and username, hobbies (at least 3), favourite movie and song, then a bio with a live preview. On **Finish**, the photo is uploaded to `avatars/<your user id>/…` in Storage, your profile row is updated, and `onboarded` is set to `true`. From then on the guard sends you to Discover.

### 3. Discover

Discover loads every onboarded user except you and sorts them by how many hobbies you share. It also loads your friend requests, so each card shows the right button:

| Card shows | When |
|---|---|
| **Add friend** | No request between you yet (or an old one was declined) |
| **Pending** | You sent a request and are waiting |
| **Respond to request** | They sent you a request (links to Requests) |
| **Message** | You are friends (opens the chat) |

### 4. Friend requests

A request is one row in `friend_requests`. Only one row can exist per pair of people, in either direction.

```mermaid
stateDiagram-v2
    [*] --> pending: Sender clicks Add friend
    pending --> accepted: Receiver clicks Accept
    pending --> declined: Receiver clicks Decline
    pending --> [*]: Sender clicks Cancel
    declined --> [*]: Either person clears it,<br/>so they can try again
    accepted --> [*]: Friends - can now chat
```

The Requests page has **Received** and **Sent** tabs and updates live. A request sent to you appears without refreshing, and the navbar badge shows how many are waiting.

### 5. Real-time chat

The chat page lists your accepted friends and loads your conversation from the `messages` table. Sending a message inserts a row; Supabase Realtime pushes that new row to your friend's open chat page.

```mermaid
sequenceDiagram
    actor A as Ananya
    participant PA as Ananya's chat page
    participant DB as Supabase Postgres
    participant RT as Supabase Realtime
    participant PB as Priya's chat page
    actor B as Priya

    PB->>RT: Subscribe to new messages for Priya
    A->>PA: Types "Hey!" and presses Enter
    PA->>PA: Show the bubble right away (Sending…)
    PA->>DB: insert into messages
    DB->>DB: RLS check - are they accepted friends?
    DB-->>PA: Saved, with id and time
    PA->>PA: Replace "Sending…" with the time
    DB->>RT: New row in messages
    RT-->>PB: Push the new message
    PB->>B: Bubble appears (under 1 second)
```

The page shows a **Live** badge while it is connected to Realtime. Messages from other friends show an unread dot in the friend list.

## Database

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "has one"
    PROFILES ||--o{ FRIEND_REQUESTS : "sends"
    PROFILES ||--o{ FRIEND_REQUESTS : "receives"
    PROFILES ||--o{ MESSAGES : "sends"
    PROFILES ||--o{ MESSAGES : "receives"

    PROFILES {
        uuid id PK "same id as the login account"
        text username UK
        text full_name
        text avatar_url
        text bio
        text_array hobbies
        text fav_movie
        text fav_song
        boolean onboarded
        timestamptz created_at
    }
    FRIEND_REQUESTS {
        bigint id PK
        uuid sender_id FK
        uuid receiver_id FK
        text status "pending, accepted or declined"
        timestamptz created_at
    }
    MESSAGES {
        bigint id PK
        uuid sender_id FK
        uuid receiver_id FK
        text content
        timestamptz created_at
    }
```

### Security rules (Row Level Security)

| Table | Who can do what |
|---|---|
| `profiles` | Any logged-in user can read profiles. You can only create and edit your own. |
| `friend_requests` | Only the two people involved can see a request. Only the sender can create it (always as `pending`) or cancel it. Only the receiver can accept or decline. Either person can clear a declined request. |
| `messages` | Only the sender and receiver can read a message. You can only send as yourself, and only to an accepted friend. |
| `avatars` storage | Anyone can view photos. You can upload photos, but only replace or delete your own. |

These rules run inside the database, so they hold even if someone edits the JavaScript in their browser.

## Run it locally

1. Clone the repo:
   ```bash
   git clone https://github.com/srm-insider/Linkup.git
   cd Linkup
   ```
2. Serve the folder with any static server, for example the VS Code **Live Server** extension (right-click `index.html` → *Open with Live Server*) or:
   ```bash
   python3 -m http.server 5500
   ```
3. Open http://127.0.0.1:5500.

Always use a server: Supabase login does not work from a `file://` page.

## Supabase setup

The app already points at the team's Supabase project. `js/supabase.js` holds the public anon key, which is safe to share because Row Level Security protects the data. To set up a new project:

1. In **SQL Editor**, run `database/schema.sql`. It creates the tables, the sign-up trigger, the security rules, Realtime and the `avatars` bucket.
   Then run `database/group-chat.sql` for group chats (tables, security rules and the `create_group` / `add_group_members` functions). Until it has been run, the app simply hides group chats.
2. In **Authentication → Providers**, enable **Email** and **Google**.
3. In **Authentication → URL Configuration**:
   - set **Site URL** to the live site, `https://linkup-teal-delta.vercel.app`
   - add every address the app runs on to **Redirect URLs**, with `/**` at the end: `https://linkup-teal-delta.vercel.app/**`, `http://127.0.0.1:5500/**`, `http://localhost:5500/**`

   Without this, Google login sends people back to the wrong address.
4. Put the project URL and anon key in `js/supabase.js`.

## Deploy

The site is a static folder, so Vercel needs no build settings.

```bash
npx vercel --prod
```

`.vercelignore` keeps `database/` and `README.md` off the live site, and `.gitignore` keeps Vercel's local files (including a token in `.env.local`) out of git.

## Folder structure

```
Linkup/
├── index.html            # Landing page
├── sw.js                 # Service worker: shows notifications (needed on Android)
├── favicon.svg, icons/   # Tab icon and phone home-screen icons
├── manifest.webmanifest  # App name and icons for "Add to Home Screen"
├── pages/
│   ├── auth.html         # Sign up / log in (email + Google)
│   ├── onboarding.html   # 4-step profile setup
│   ├── discover.html     # Find people by shared hobbies
│   ├── requests.html     # Received / sent friend requests
│   ├── chat.html         # Real-time chat
│   ├── profile.html      # View and edit profiles
│   └── legal.html        # About, Privacy, Terms
├── css/
│   ├── global.css        # Shared design tokens and components
│   └── <page>.css        # One file per page
├── js/
│   ├── supabase.js       # Shared Supabase client
│   ├── guard.js          # Login check and redirects
│   ├── app-shell.js      # Guard + navbar for Discover and Chat
│   ├── notify.js         # Notifications, pop-ups, unread count in the tab title
│   ├── cache.js          # Saves each page's last data for instant reloads
│   └── <page>.js         # One file per page
├── components/
│   ├── navbar.js / .css  # Top bar and mobile tab bar
│   └── footer.js         # Shared footer
└── database/
    ├── schema.sql        # Tables, trigger, security rules, Realtime, storage
    └── group-chat.sql    # Group chat tables, rules and functions
```

## Contributing

- Create a branch named after your task, for example `T4-landing-page`.
- Open a Pull Request into `dev`, with screenshots for UI work. Never push to `main` or `dev` directly. Only the team lead merges `dev` into `main`.
- Edit only your own files. Ask in the group before changing a shared file.
- Use the colours, fonts and classes from `css/global.css`; don't hard-code colours.
- Every page must work on phones (360px) and desktop.
- Never commit the Supabase `service_role` key or any password.
