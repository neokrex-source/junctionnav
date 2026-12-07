# JunctionNav

Turn-by-turn navigation with junction views for ramps, forks, exits and divider splits, with lane
guidance, live traffic, offline maps by country for Asia and the places around you, in fourteen
languages.

- **Open the app:** {{SITE_URL}}
- **Android:** [JunctionNav.apk](https://github.com/{{SITE_REPO}}/releases/download/android/JunctionNav.apk) (Android 7 or newer). Open it on the phone, tap the downloaded file and allow the install.

This repository holds what is published, and the jobs that keep the data fresh:

- the website with its offline maps catalog and places data (GitHub Pages, deployed by
  `.github/workflows/pages.yml` from the app build on the `app` branch),
- the offline maps by country (the `maps-*` releases, rebuilt monthly by `offline-pack.yml`),
- the places around you (rebuilt weekly by `places.yml`),
- the traffic news feed (the `traffic-news` branch, every 20 minutes by `traffic-news.yml`),
- the Android installer (the `android` release).

The app's source code is private; the app build, this page, the workflows and the data builders
are published here from it automatically, so changes made here directly are replaced.

Developed by **Dr. Mohd Anuaruddin Ahmadon**, Universiti Teknologi PETRONAS.
