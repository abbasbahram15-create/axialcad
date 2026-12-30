# Turn on the Google sign-in

The sign-in is built and tested with a stand-in for Google. Three things are missing, and only you can supply them: a web address, a Google client ID and the list of approved email addresses. Until then the build stops with a message.

The client ID is free, and a web address can be free too.

## 1. Choose the web address

The `web` folder needs a permanent HTTPS address, for example `https://axialcad.example.com/`. iPhone users install the app from there. **Android needs it too**: Google sends people back to a small page on that address, which hands them to the app.

Choose an address you will keep. Web users' drawings are stored per address and do not follow a move.

## 2. Make the Google client ID

1. Open <https://console.cloud.google.com/> with the Google account that should own AxialCad, and create a project named `AxialCad`.
2. Open **Google Auth Platform** and press **Get started**. App name: `AxialCad`. Audience: **External**. Enter your email address where it asks for one.
3. Under **Audience**, press **Publish app**. AxialCad asks only for the name and email address, so there should be no "unverified app" warning.
4. Under **Clients**, press **Create client** and choose **Web application**. Choose this type for Android as well.
5. Under **Authorized redirect URIs**, add your address followed by `signin.html`, for example:

   `https://axialcad.example.com/signin.html`

6. Press **Create** and copy the **Client ID**. It ends in `.apps.googleusercontent.com`.

The client ID is not a secret. Google may also show a *client secret*: AxialCad does not use it, so do not send it to anyone.

Google says changes there can take from 5 minutes to a few hours to work.

## 3. List who may sign in

Only people you approve can sign in. Everybody else is told that they have no access.

- List the exact address each person uses for their Google account, **including your own**. Capital letters do not matter.
- Adding or removing somebody needs a new version of the app. A removed person keeps access in the old version until their app is updated.
- The app holds only a fingerprint of each address, not the address itself. Somebody who already knows an address could check whether it is on the list.
- With an empty list the build stops, and the app would let nobody in.

## 4. Fill in `app/signin.json`

```json
{
  "clientId": "1234567890-abc.apps.googleusercontent.com",
  "site": "https://axialcad.example.com/",
  "allow": ["you@example.com", "colleague@example.com"]
}
```

Then raise the version in `app/version.json`, build as described in [RELEASE.md](RELEASE.md), and put the new `web` folder on the address **before** giving out the APK.

## What to expect

- People sign in once, online. After that the app works offline until they sign out in Settings.
- Drawings are never uploaded. The name and email address stay on the device.
- After a sign-out the drawings stay on the device, and the next approved person who signs in there can open them.
- You do not get a list of who signed in. That would need a server.
- The check runs inside the app, because there is no server. It stops normal use without an account, but not a skilled person who modifies the app itself.
