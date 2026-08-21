# VocabEngine Mobile

React Native / Expo app for Spanish vocabulary learning.

## Setup

### 1. Install dependencies
```
cd "C:\Language app\Mobile app"
npm install
```

### 2. Install Expo Go on your Android phone
Search "Expo Go" in the Play Store and install it.

### 3. Make sure your phone and PC are on the same WiFi

### 4. Start the app
```
npx expo start
```

A QR code will appear in the terminal. Open Expo Go on your phone and scan it.

## Importing vocabulary

You have two options:

### Option A — Via the app (easiest)
1. Open the app on your phone
2. Go to **Settings** tab
3. Tap **Import from JSON File**
4. Pick any `vocab_batch_XX.json` file from your Downloads or Files

### Option B — Copy batch files
Copy any `vocab_batch_XX.json` from your web app folder into this mobile app folder,
then import via the Settings tab in the app.

The app uses the same JSON format as the web app, so all your existing vocabulary batches work directly.

## Features
- ✅ Adaptive practice sessions (multiple choice, text input, token ordering, speaking)
- ✅ SRS spaced repetition (SM-2 algorithm)
- ✅ Priority stars per word
- ✅ Full vocabulary browser with search and filter
- ✅ Answer breakdown on results screen
- ✅ Light and dark mode (follows system)
- ✅ XP, levels, and streak tracking
- ✅ Listening mode — Spanish dialogues read aloud by the phone, script hidden by default
- 🚧 Conversation mode (coming soon)
- 🚧 Audio playback for exercises (coming soon)

## Listening mode

The **Listen** tab plays authored Spanish dialogues through the phone's own text-to-speech
engine, so no audio files ship with the app and nothing is downloaded.

Each character is cast with a different voice from those the phone has installed. The
automatic casting deliberately spreads across **regions and genders** — a Madrid waiter
and a Mexico City customer in the same scene — because two accents are distinguishable
from the first syllable, and the mix is exposure rather than noise.

Tap a character in the **The Scene** card to hear and change their voice; each option
plays that character's own opening line, and the choice is remembered per dialogue.
"Automatic" hands them back to the default casting.

Where the phone has fewer Spanish voices than the dialogue has characters, they share a
voice and are separated by pitch instead. More voices make this much easier to follow —
install them under **Android Settings → System → Languages & input → Text-to-speech
output**.

Playback starts with the transcript hidden — the script is meant as a check after
listening, not as something to read along with. Reveal it a line at a time by tapping, or
all at once with the Script control, and tap a revealed line again for its translation.

New dialogues are added to [`src/dialogues.ts`](src/dialogues.ts); the tab and the player
both read from that one map, so nothing else needs editing.
