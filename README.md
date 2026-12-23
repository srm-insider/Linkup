# Linkup

Linkup is a real-time chat app, like a mini social app for college students. You sign up, set up a short profile, find people who share your interests, send them a friend request, and chat once they accept.

Built by the SRM Insider recruits team, December 2026.

**Live site:** https://linkup-teal-delta.vercel.app

## Features

1. **Sign up or log in** with email and password, or with Google.
2. **Onboarding** (first login only): 4 quick steps to add your photo, username, hobbies, favourite movie and song, and a short bio.
3. **Discover**: browse real users, sorted by how many hobbies you share. Search by name or hobby, filter by interest, and send a friend request from each card.
4. **Friend requests**: accept or decline requests you receive, and cancel the ones you sent. Both people see changes live, without refreshing.
5. **Chat**: message your friends in real time. New messages appear in under a second, and your history is saved.
6. **Profile**: view anyone's profile and edit your own, including your photo.

Pages you need to be logged in for send logged-out visitors to the login page. New users are sent to onboarding first.

## Tech stack

- **Frontend:** plain HTML, CSS and JavaScript (no frameworks or build step)
- **UI design:** Google Stitch
- **Backend:** [Supabase](https://supabase.com) for auth, the Postgres database, photo storage and Realtime messages
- **Hosting:** [Vercel](https://linkup-teal-delta.vercel.app) (static site, no build step)

## Run it locally

1. Clone the repo:
   ```bash
   git clone https://github.com/srm-insider/Linkup.git
   cd Linkup
   ```
2. Open the folder in VS Code and start it with the **Live Server** extension (right-click `index.html` → *Open with Live Server*). Any static server works, for example `python3 -m http.server 5500`.

Always use a local server or the deployed site: Supabase login does not work from a `file://` page.

## Supabase setup

The app already points at the team's Supabase project (`js/supabase.js` holds the public anon key, which is safe to share). To set up a new project:

1. In **SQL Editor**, run `database/schema.sql`. It creates the `profiles`, `friend_requests` and `messages` tables, the security rules (Row Level Security), Realtime, and the `avatars` storage bucket.
2. In **Authentication → Providers**, enable **Email** and **Google**.
3. In **Authentication → URL Configuration**, set the Site URL and add every address the app runs on to **Redirect URLs**, for example `http://127.0.0.1:5500/**`, `http://localhost:5500/**` and the deployed site. Google login fails without this.
4. Put the project URL and anon key in `js/supabase.js`.

Security rules in short: you can only send requests as yourself, only the receiver can accept or decline, and messages can only be sent between accepted friends.

## Folder structure

```
Linkup/
├── index.html        # Landing page
├── pages/            # auth, onboarding, discover, requests, chat, profile
├── css/              # global.css (shared design tokens) + one CSS file per page
├── js/
│   ├── supabase.js   # shared Supabase client
│   ├── guard.js      # login check and redirects
│   ├── app-shell.js  # login check + navbar for Discover and Chat
│   └── …             # one JS file per page
├── components/       # navbar.js + navbar.css, footer.js
└── database/         # schema.sql (tables, security rules, Realtime, storage)
```

## Contributing

- Create a branch named after your task, for example `T4-landing-page`.
- Open a Pull Request into `dev`, with screenshots for UI work. Never push to `main` or `dev` directly. Only the team lead merges `dev` into `main`.
- Edit only your own files. Ask in the group before changing a shared file.
- Use the colours, fonts and classes from `css/global.css`; don't hard-code colours.
- Every page must work on phones (360px) and desktop.
- Never commit the Supabase `service_role` key or any password.
