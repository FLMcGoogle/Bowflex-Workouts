# Install the Bowflex Progress update

This updates your existing app at https://flmcgoogle.github.io/Bowflex-Workouts/.
It does not create a new app or change your Supabase project.

## 1. Update Supabase once

Open your existing Supabase project, select SQL Editor, start a new query, paste all of `supabase-update-v2.sql`, and click Run.

This adds repetitions, personal exercise preferences and a transaction-safe save function. It keeps your existing workouts, authentication and security policies. You do not need to change your URL or public key.

Apply this before uploading the app. If you upload first, new saves remain on the device until the SQL update is applied and you select Retry cloud sync.

## 2. Upload the app files to GitHub

1. Unzip `bowflex-app-update.zip` on your computer.
2. Open https://github.com/flmcgoogle/Bowflex-Workouts in your browser.
3. Select Add file → Upload files.
4. Drag the CONTENTS of the unzipped `Bowflex-Workouts` folder into the upload area. Include the `catalog` folder. Do not upload the ZIP or the outer `Bowflex-Workouts` folder.
5. Choose Commit changes.

The package contains fewer than 100 files, so it can be uploaded in one batch. Existing files are replaced with the updated versions. Your current config.js is included unchanged.

GitHub Pages will rebuild using the repository's existing settings. Once its deployment finishes, refresh the app. If you still see the old screen, close and reopen it, then refresh again. Do not clear website data; that can remove device-only workouts.

## 3. Use the new controls

- Exercises: search, filter by exercise type or muscle group, and sort the catalog. Switch Active on for movements in your routine.
- Today: shows active exercises. Open “Show how to do this exercise” for the manual pictures. Expand full instructions for setup and key points, or open the larger image.
- Track repetitions: optional for each exercise, available in both the catalog and daily tracker. Turning it off retains previously recorded reps.
- Custom exercise: add an exercise from other equipment or an activity you want to track; it is automatically active. For an unweighted movement, leave weight at zero.
- Trends: choose an exercise and Weight or Repetitions. Inactive exercises with historical data remain available.
- Drafts: weight, reps, completion and notes stay on the device while you move between tabs or refresh. Select Save Workout to add the session to history and sync it.

The original ten exercises are active initially. Existing exercise names remain linked to their history. Standing Leg Curl remains a custom exercise because it is not in this manual.

## Checks completed

Catalog: 79 unique manual exercises and 79 instruction-image files; all referenced images exist. Regression checks cover historical naming, activation, draft retention, custom exercises, repetition preservation, account-specific caches, pending cloud-save retention/retry, and 120 repeated chart resizes at pixel ratios 1, 2 and 3. DOM interaction checks cover search, filtering, adding exercises, saving and changing report selections.

This update has not been published to your live app. Physical-phone browser testing and executing the SQL against your Supabase project require your environment; neither has been performed here.
