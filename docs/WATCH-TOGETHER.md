# Abandoned Watch Together groups

Jellyfin keeps a Watch Together (SyncPlay) group until its last member presses
Leave or fully disconnects. Stopping the video is not enough, and there is no
time limit, so a forgotten group can stay in everyone's list for days.

## How it works

- The gateway (`deploy/Caddyfile`) sends every `/SyncPlay/List` request through
  the community service (`backend/src/watchTogether.js`). It asks Jellyfin as
  usual, then leaves out abandoned groups.
- A group is hidden once none of its members has played anything for 15 minutes.
  A paused video counts as playing. A new group gets its 15 minutes too.
- It comes back when the group itself plays again. A member watching something
  alone does not bring it back.
- Who is playing comes from the session check the Analytics page already makes
  every 10 seconds, so this needs Analytics on and its Jellyfin API key set.

## Limits

- The group is hidden, not ended: Jellyfin has no way to remove someone else
  from a group. Restarting Jellyfin clears all groups.
- After the community service restarts, an abandoned group shows for up to
  15 minutes again.
- Apps that connect to Jellyfin directly, not through the gateway, still see
  every group.

## Safety

- If the community service is down, Caddy sends the request straight to Jellyfin.
- If it doesn't know who is playing, or can't read Jellyfin's answer, it passes
  Jellyfin's answer on unchanged.
