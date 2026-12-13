# STAY Highlights update

Unzip at your repo root (where index.html is), overwriting:

    unzip -o stay-highlights-update.zip

New:     js/highlights.js, js/highlights-core.js, highlights.css, tests/ui/highlights.test.mjs
Changed: index.html, sw.js, vercel.json, package.json, README.md,
         js/state.js, js/chats.js, js/panels.js, js/app.js

No SQL to run. No new dependencies. Nothing changes in Supabase.

If you edited any "Changed" file since your last upload, do NOT overwrite it:
apply `highlights-changes.patch` instead (`git apply highlights-changes.patch`)
or copy the small edits by hand (each is a few lines, see the patch).

Undo with git: git checkout -- index.html sw.js vercel.json package.json README.md js/state.js js/chats.js js/panels.js js/app.js
               rm js/highlights.js js/highlights-core.js highlights.css tests/ui/highlights.test.mjs

## What it does
- Chat menu (⋮) and Group info -> **Highlights**.
- Opening a chat with unread messages shows a banner: "3 high priority · 2 due of 13 new".
- Every message gets a level and a reason:
    High    mentioned you, replied to you, asked you directly (DMs), poll to vote on,
            marked urgent, or a deadline within 48 hours
    Medium  later deadline, addressed to everyone, pinned
    Low     files, photos, links, deadlines already passed
- Deadlines are read from the text ("tomorrow 9am", "by friday", "20th dec") and resolved
  against when the message was sent, shown as "Due Tomorrow, 9:00 AM · in 16 h".
- Reply / Later (saves to Read later) / Done on each card. Tap a card to jump to the message.
- Everything else is only counted: "133 other messages can wait".
- Works in end-to-end encrypted chats (it runs on your device, after decryption).

## Test
    npm run test:ui
