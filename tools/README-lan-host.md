# Always-on LAN relay (homeserver)

On home Wi-Fi, open **http://192.168.1.14:8787/** on both devices. In LAN mode,
choose HOST on one and JOIN on the other; leave the prefilled address alone.
This is plain LAN HTTP, not the public PWA or an internet multiplayer server.

## Install and verify (homeserver only)

1. Use Debian's `/usr/bin/node` and create a locked system user/group `ob`
   (`useradd --system --user-group --no-create-home --home-dir /nonexistent
   --shell /usr/sbin/nologin ob`). Never run the service as the publisher.
2. Install the merged `tools/lan-host.mjs` under `/opt/operation-blackout/tools/`
   (root-owned and not writable by `ob`). Create `/opt/operation-blackout/dist`
   owned by `server:ob`, mode `2750`, with a root-owned parent. The publisher can
   replace the build; `ob` can read it but cannot create or modify it.
3. Back up the installed firewall helper and the maintenance source. In the
   existing `~/server/maintenance/firewall_setup.py` policy and its installed
   helper, allow TCP 8787 only on LAN interfaces `wlo1`/`eno1` from
   `192.168.1.0/24` and drop other ingress to 8787 **before** the broad Tailscale
   accept. Apply only those changes, preserving the installed policy for all
   other traffic. Validate and load atomically using the custom firewall
   helper; do not enable Debian's `nftables.service`.
4. The canonical `ob-herenow-publish.sh` on the homeserver copies the verified
   standalone artifact into `dist/Operation Blackout.html` after public publish
   succeeds. It can also repair the LAN copy from an unchanged accepted release
   already published. The file is group-readable and replaced atomically; new
   page loads use it without restarting the relay or disrupting active matches.
5. Install the unit as `/etc/systemd/system/lan-host.service`. Run
   `systemctl daemon-reload`, `systemctl enable --now lan-host.service`, then
   `systemctl restart lan-host.service` and `systemctl is-active lan-host.service`.
   Compare SHA-256 of the LAN root with public `/standalone.html`, not the public
   PWA index. Then verify the bookmark and HOST/JOIN from two home LAN devices.

To disable the relay, run `systemctl disable --now lan-host.service`. Restore
the backed-up publisher and firewall files and reload the custom policy if
rolling back the installation. No hosts, firewalls or services outside this
homeserver are needed.