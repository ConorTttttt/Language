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
- 🚧 Conversation mode (coming soon)
- 🚧 Audio playback for exercises (coming soon)
