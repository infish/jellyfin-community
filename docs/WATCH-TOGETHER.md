# Stuck Watch Together groups

Jellyfin keeps a Watch Together (SyncPlay) group until each member's app presses
Leave or disconnects. Stopping the video is not enough, and there is no time
limit, so a group can stay in everyone's list for days. We do two things about it.

## 1. Apps join and listen as the same device

An app talks to Jellyfin in two ways: normal requests ("join this group") and a
live connection, where Jellyfin sends news ("you are in the group"). Normal
requests carry the app's device ID. The live connection didn't, so Jellyfin used
the ID saved at sign-in. After an app update changes the ID, Jellyfin sees two
devices: one joins, the other gets the news. The app shows nothing, has no Leave
button, and stays in the group forever.

- The web app adds its name and device ID to the live connection's address
  (`web/src/utils/jellyfin-apiclient/socketIdentity.ts`, patch 0012).
- The gateway (`deploy/Caddyfile`, `@socketDevice`) turns them into the sign-in
  header Jellyfin reads. Without them, or when an app sends its own header,
  nothing changes.

## 2. Abandoned groups are hidden

- The gateway sends `/SyncPlay/List` and `/SyncPlay/Ping` through the community
  service (`backend/src/watchTogether.js`), which passes them on to Jellyfin.
- An app that is really in a group sends a ping every minute. A member counts as
  watching in the group when they are playing something and one of their apps is
  pinging. Someone watching alone does not count.
- A group is hidden once nobody has watched in it for 15 minutes. A paused video
  counts as playing. A new group gets its 15 minutes too. A hidden group comes
  back when someone watches in it again.
- Members who connect to Jellyfin directly never ping through the gateway. Their
  group stays listed while two of them play the same thing.
- Who is playing comes from the session check the Analytics page already makes
  every 10 seconds, so this needs Analytics on and its Jellyfin API key set.

## Limits

- The group is hidden, not ended: Jellyfin has no way to remove someone else
  from a group. Restarting Jellyfin clears all groups.
- Pings say who, not which group. If someone is stuck in one group and watching
  in another, both are listed.
- After the community service restarts, an abandoned group shows for up to
  15 minutes again.
- Apps that connect to Jellyfin directly get neither part.

## Safety

- If the community service is down, Caddy sends both requests straight to Jellyfin.
- If it doesn't know who is playing, or can't read Jellyfin's answer, it passes
  Jellyfin's answer on unchanged.
