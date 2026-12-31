# Spike #424: edge detection and auto-crop for Scan Document

## Recommendation

**Adopt `react-native-document-scanner-plugin`.** The owner made this decision on 2026-12-31 and skipped the adopt gate.

This spike did not run the library on a device. It did not build a native app. See [Not done: needs a human](#not-done-needs-a-human).

**Source labels** in this document:

- **Package:** the installed source of `react-native-document-scanner-plugin` 2.0.4. Paths are relative to the package root. Other packages have their name before the path.
- **Repo:** a file in this repository.
- **General knowledge (not checked):** nobody checked this fact for this spike.

## Options

Only the first row has a source in installed code. All other rows are general knowledge (not checked), except where the row says otherwise.

| Option | Platforms | User can adjust crop | Perspective fix | New architecture | Cost |
|---|---|---|---|---|---|
| `react-native-document-scanner-plugin` | Android and iOS (package) | Yes, in the system scanner UI (not checked) | Yes, by ML Kit and VisionKit (not checked) | TurboModule (package) | Development build |
| `@infinitered/react-native-mlkit-document-scanner` | Android only | Yes | Yes | Not known | Development build. iOS needs a second solution |
| Own Expo module on VisionKit and ML Kit | Android and iOS | Yes | Yes | Yes | Development build, plus Swift and Kotlin code that we maintain |
| `react-native-vision-camera` with OpenCV | Android and iOS | Only if we build the UI | Only if we write the code | Not known | Development build, plus detection code and crop UI. Highest cost |
| `expo-image-picker` `allowsEditing` | Android and iOS | Square crop only on iOS | No | Works now | None. Rejected in epic #355 |

## Answers to the 10 questions

### 1. Which library gives edge detection, auto-crop, and perspective fix?

`react-native-document-scanner-plugin`. The other options are in the table above.

- Android uses the ML Kit document scanner, `com.google.android.gms:play-services-mlkit-document-scanner:16.0.0`. Source: package, `android/build.gradle`.
- iOS uses `VNDocumentCameraViewController` from VisionKit. Source: package, `ios/DocScanner/DocScanner.swift`.
- The license is MIT. The peer dependencies are `react` and `react-native`, with any version. Source: package, `package.json`.
- The system scanners detect the edges, crop the page, and correct the perspective. Source: general knowledge (not checked).

The JavaScript call is `scanDocument(options)`. Source: package, `src/index.tsx` and `src/NativeDocumentScanner.ts`.

| Option | Android | iOS |
|---|---|---|
| `croppedImageQuality` (0 to 100, default 100) | Applies only to `responseType: 'base64'` | Applies to files and base64 |
| `maxNumDocuments` | Sets the page limit | Ignored |
| `responseType` (`imageFilePath` default, or `base64`) | Supported | Supported |

Source: package, `android/src/main/java/com/documentscanner/DocumentScannerModule.kt`, `ios/DocumentScanner.mm`, and `ios/DocScanner/DocScanner.swift`.

The response has `status` (`success` or `cancel`) and `scannedImages` (a list of strings). Source: package, `src/NativeDocumentScanner.ts`.

Failures (source: package, the Android and iOS files above):

- **User cancels:** the promise resolves with `status: 'cancel'` on both platforms.
- **Android rejects** when the scanner cannot start. It also rejects when a base64 conversion cannot find the file.
- **Android can stay pending.** The code handles only the "OK" and "canceled" results. For another result code, the promise does not settle.
- **iOS rejects** when the device does not support the scanner, when VisionKit fails, or when a page cannot be converted or written.

The config plugin is `react-native-document-scanner-plugin`. Its one option is `cameraPermission`, which sets `NSCameraUsageDescription` on iOS. It changes nothing on Android. Source: package, `app.plugin.js` and `expo-plugin/src/withDocumentScanner.ts`.

### 2. Can the user adjust the detected corners?

Yes, but this is not checked on a device.

- The library has no crop option. The old option `letUserAdjustCrop` is not in version 2.0.4. Source: package, `src/NativeDocumentScanner.ts`.
- Android starts the scanner in `SCANNER_MODE_FULL`. Source: package, `DocumentScannerModule.kt`.
- The ML Kit and VisionKit screens let the user adjust the corners before the user accepts the page. Source: general knowledge (not checked).

The module does not call `setGalleryImportAllowed`, so the ML Kit default applies. Source: package, `DocumentScannerModule.kt`. **The default is not checked.** If the scanner shows a gallery import button, the user can import a picture. Epic #355 allows only a camera scan. Check this on a device.

### 3. What does it cost to move from Expo Go to a development build?

The library has native code, so it does not run in Expo Go. Source: package, `README.md`.

See [Build cost](#build-cost) and [Build setup steps](#build-setup-steps).

### 4. Does the library work with Expo SDK 54 and the new architecture?

The source says yes for the new architecture. No native build proves it yet.

- `codegenConfig` is in `package.json`, with the type `modules`. Source: package.
- Android marks the module as a TurboModule. Source: package, `android/src/main/java/com/documentscanner/DocumentScannerPackage.kt`.
- iOS implements `getTurboModule`. Source: package, `ios/DocumentScanner.mm`.
- The app has `newArchEnabled: true`. Source: repo, `frontend/app.json`.
- Minimum Android SDK: the library default is 24. A root project value replaces it. Source: package, `android/build.gradle` and `android/gradle.properties`. The React Native default is also 24. Source: installed `react-native`, `gradle/libs.versions.toml`.
- Minimum iOS: the pod uses `min_ios_version_supported`. Source: package, `DocumentScanner.podspec`. In React Native 0.81 this value is 15.1. Source: installed `react-native`, `scripts/cocoapods/helpers.rb`.
- The package is developed against React Native 0.81.0. Source: package, `package.json`. The app has 0.81.4. Source: repo, `frontend/package.json`.

### 5. Does a cropped scan give better extract results than a plain photo?

**Not done.** It needs a development build on a real phone and real documents. See [Not done: needs a human](#not-done-needs-a-human).

### 6. How large is the output file? Does it fit in `max_file_bytes`?

**Not measured.** This document gives no size.

- The seeded limit is 10485760 bytes (10 MB). Source: repo, `docs/development_faq.md`.
- On Android, the file output ignores `croppedImageQuality`. ML Kit makes the JPEG. Source: package, `DocumentScannerModule.kt`.
- On iOS, the default quality is 100, so set a lower value. Source: package, `ios/DocScanner/DocScanner.swift`.
- The app must check the size of the output, and compress it when it is too large. `expo-image-manipulator` `~14.0.8` can do this. Source for the version: installed `expo`, `bundledNativeModules.json`.

### 7. Can the app delete the scan file? Where does the library write its files?

The library has no `deleteScan` function and no delete function in JavaScript. Source: package, `src/index.tsx`. The app must delete the files.

The app function `deleteCachedFile` deletes only a file under `Paths.cache`. Source: repo, `frontend/lib/cached-file/index.ts`.

**Android**

- In `imageFilePath` mode, the library writes no file. It returns `page.imageUri` from ML Kit. Source: package, `android/src/main/java/com/documentscanner/DocumentScannerModule.kt`.
- ML Kit writes the file in the cache folder of the app. Source: general knowledge (not checked).
- **Can `deleteCachedFile` delete it?** Expected yes, because the file is in the cache. Not proven. Check the real URI on a device.

**iOS**

- The library writes `DOCUMENT_SCAN_<page>_<yyyyMMdd_HHmmss>.jpg` in the **Documents** folder (`.documentDirectory`), not in the cache. Source: package, `ios/DocScanner/FileUtil.swift` (`createImageFile`), called from `ios/DocScanner/DocScanner.swift`.
- **Can `deleteCachedFile` delete it?** **No.** It refuses a URI outside `Paths.cache`, and it gives no error.
- Story #426 must move each iOS file into the cache folder. The delete rule stays strict.
- iOS can include the Documents folder in device backups. Source: general knowledge (not checked). This is a second reason to move the file at once.

`FileUtil.swift` has a `deleteImage` function, but no code exports it to JavaScript. Source: package, `ios/DocumentScanner.mm`.

### 8. What happens on web and in Expo Go?

- The package calls `TurboModuleRegistry.getEnforcing('DocumentScanner')` when a file imports it. Source: package, `src/NativeDocumentScanner.ts`.
- In Expo Go, the native module is missing, so **the import throws**. Source for the throw: general knowledge (not checked). The app must load the library inside a guard, not with a top-level import.
- On web, `react-native-web` has no `TurboModuleRegistry`. Source: installed `react-native-web`, `dist/index.js`. The web code must not import the library.
- The app already has a separate web file. Keep the web fallback there. Source: repo, `frontend/lib/document-scan/index.web.ts`.

If the scanner fails for any reason, the app uses the plain camera photo (one page).

### 9. How does the library handle more than one page? Can the app limit the page count?

Both platforms return one string for each page in `scannedImages`.

- **Android:** `maxNumDocuments` sets the ML Kit page limit. Source: package, `DocumentScannerModule.kt`.
- **iOS:** `maxNumDocuments` is **ignored**. The native code does not pass it on, and it returns all pages. Source: package, `ios/DocumentScanner.mm` and `ios/DocScanner/DocScanner.swift`.

So the app can limit the count only on Android. On iOS, the app must trim the list to the limit, tell the user, and delete the files of the extra pages.

The seeded `max_pdf_pages` is 5. Source: repo, `docs/development_faq.md`.

### 10. Which library builds a PDF with one JPEG image on each page? Does the backend accept it?

**Use `pdf-lib`.** It is pure JavaScript, so it needs no native build. It embeds JPEG bytes unchanged as a `DCTDecode` stream. Source: general knowledge (not checked).

The backend accepts a scanned PDF only when it has these properties. Source: repo, `backend/libs/lifemancloud/src/infrastructure/shared/pdf_reader_adapter.rs`.

- The PDF is not encrypted.
- It has no text.
- Each page has exactly one image.
- The only filter of the image is `DCTDecode`.

**No test shows that the backend accepts a `pdf-lib` PDF.** Story #427 checks it with a backend test.

## Build cost

| Item | Cost | Source |
|---|---|---|
| Local Android build | Install JDK 17 and the Android SDK. No build limit | General knowledge (not checked) |
| EAS cloud build | No local SDK. Each build uses one build of the monthly free limit | Repo, `docs/development_faq.md` |
| Keystore | A development package id gets its own keystore. The owner must back it up | Repo, `docs/development_faq.md` ("Keystores") |
| iOS build | Needs a paid Apple Developer account, a bundle id, and device registration. **Not set up in this repo** | General knowledge (not checked). Repo: `frontend/eas.json` has only APK profiles, and `frontend/app.json` has no `ios.bundleIdentifier` |
| CI | No change. CI runs Vitest and no native build | Repo, `.github/workflows/` and `docs/agents/testing.md` |
| Team workflow | Build again only after a native dependency or native config change. JavaScript changes load from Metro | General knowledge (not checked) |

## Build setup steps

Story #425 follows these steps. It sets up Android only. Nobody ran these steps.

1. In `frontend/`, run `npx expo install expo-dev-client`. Make sure that the version is `~6.0.20`. Source: installed `expo`, `bundledNativeModules.json`.
2. Add a `development` profile to `frontend/eas.json`. Set `developmentClient: true`, `distribution: "internal"`, and `android.buildType: "apk"`.
3. Give the development build its own app name and package id in `frontend/app.config.ts`. Then it installs beside the production app.
4. Change the profile rules in `frontend/eas-config.test.ts`. Now each profile must use an `https` tenant origin, and each tenant must have exactly one profile. A `development` profile does not obey these rules. Source: repo.
5. Build the app. Use one of these commands:
   - Cloud: `npx eas-cli build --platform android --profile development`.
   - Local: `npx expo run:android`, with JDK 17 and the Android SDK.
6. Install the APK on the phone.
7. From the repository root, run `./build_and_start_app.sh dev --device`.
8. In the development app, open the Metro server URL: the LAN address of the computer and the frontend port.

Notes:

- With `expo-dev-client` installed, `expo start` targets the development build by default. Expo Go can need the `--go` option. Source: general knowledge (not checked). Check the Expo Go steps in `docs/development_faq.md`.
- The script prints an `exp://` URL for Expo Go. Source: repo, `frontend/start_frontend.sh`.

Story #426 then adds `react-native-document-scanner-plugin` and its config plugin. The app needs a new build after that change.

## Edge cases

| Case | Expected result | Source |
|---|---|---|
| Android device with no Google Play services | The scanner cannot start and the promise rejects. The app uses the plain camera photo | Package (`DocumentScannerModule.kt` rejects on a start failure). The device behavior is not checked |
| Android device with low memory | ML Kit can refuse to run. The app uses the plain camera photo | General knowledge (not checked) |
| First scan on Android with no network | Play services can need a download of the scanner module first | General knowledge (not checked) |
| Simulator with no camera | iOS reports that the scanner is not supported. The app uses the plain camera path, which reports that the camera is not available | Package (`DocScanner.swift`). Repo (`frontend/lib/document-scan/index.ts`) |
| Expo Go | The import throws. The guarded load uses the plain camera photo | See question 8 |
| Low contrast between page and table | Detection can fail. The user adjusts the corners or uses the manual capture | General knowledge (not checked) |

**Camera permission on Android:** `expo-image-picker` declares `android.permission.CAMERA`. Source: installed `expo-image-picker`, `android/src/main/AndroidManifest.xml`. The scanner README says that an app with this permission must request it before a scan. Source: package, `README.md`. Keep the permission request before the scanner call.

## Data and Terms

- Page detection runs on the device. Source: general knowledge (not checked).
- Google ML Kit can send device data and usage metrics to Google. Source: general knowledge (not checked). **The owner must check this against the Google ML Kit terms** before release.
- The scanner is a new third-party component, so story work must check the Terms of Service. Source: repo, `AGENTS.md`.
- The spike changes no product code, so it needs no Terms change.

## Not done: needs a human

Do not put real document images or personal data in the repository or in the issue.

### Device tests

| Test | Result |
|---|---|
| [ ] Android with Play services: the scan starts and returns a cropped page | Not done |
| [ ] Android without Play services: the app uses the plain camera photo | Not done |
| [ ] iPhone: the scan starts and returns a cropped page | Not done |
| [ ] Android and iPhone: the user can adjust the crop | Not done |
| [ ] Android: the scanner shows no gallery import button | Not done |
| [ ] Android: the file URI is in the app cache, and the app can delete the file | Not done |
| [ ] iPhone: the file is in Documents, and the app moves and deletes it | Not done |
| [ ] Page limit: Android stops at the limit, and iPhone trims to the limit | Not done |
| [ ] Output size of one page and of the maximum page count, against `max_file_bytes` | Not done |

### OCR comparison (5 to 10 real documents)

Use different types, for example an insurance card, a receipt, and a registration. For each cell, record only "correct", "partly correct", or "wrong". Do not record the document values.

| # | Document type | Plain photo: title | Plain photo: content | Plain photo: date | Cropped scan: title | Cropped scan: content | Cropped scan: date |
|---|---|---|---|---|---|---|---|
| 1 | | | | | | | |
| 2 | | | | | | | |
| 3 | | | | | | | |
| 4 | | | | | | | |
| 5 | | | | | | | |
| 6 | | | | | | | |
| 7 | | | | | | | |
| 8 | | | | | | | |
| 9 | | | | | | | |
| 10 | | | | | | | |
