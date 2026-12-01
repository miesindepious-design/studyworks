/**
 * Voice chat configuration.
 *
 * Voice has two ways to introduce two browsers to each other:
 *
 * 1. A dedicated Socket.IO signaling server. Fast and reliable, but it is a
 *    separate long-lived process — a serverless HTTP API cannot answer a
 *    Socket.IO handshake. Set VITE_VOICE_SIGNALING_URL to that server's
 *    address to use it.
 *
 * 2. The free serverless path: Trystero over public Nostr relays. No
 *    infrastructure at all, so this is what voice uses when there is no
 *    dedicated signaling server.
 *
 * The audio itself is always peer-to-peer WebRTC in both cases.
 */

/**
 * The relays the serverless path talks to.
 *
 * These are pinned here rather than taken from the library's defaults
 * because the desktop app's Content Security Policy has to name every host
 * it may open a socket to — a relay the policy does not allow simply cannot
 * be reached, and the failure is silent. Keeping the list in one place
 * means the app and the policy are edited together.
 *
 * A relay that is down is skipped; the rest carry on. They are public
 * services, so this list is expected to need the occasional refresh.
 */
export const VOICE_RELAY_URLS: string[] = [
  'wss://0x-nostr-relay.fly.dev',
  'wss://bendernostur.duckdns.org:8443',
  'wss://cdn.satellite.earth',
  'wss://nos.lol',
  'wss://nostr.chaima.info',
  'wss://nostr.christiansass.de',
  'wss://nostr.rblb.it',
  'wss://nostr.red5d.dev',
  'wss://nostr.robosats.org',
  'wss://nostr.stakey.net',
  'wss://nostrcity-club.fly.dev',
  'wss://relay-dev.gulugulu.moe',
  'wss://relay.aarpia.com',
  'wss://relay.agentry.com',
  'wss://relay.bitmacro.cloud',
  'wss://relay.bullishbounty.com',
  'wss://relay.degmods.com',
  'wss://relay.flashapp.me',
  'wss://relay.grigic.org',
  'wss://relay.hackshed.dev',
  'wss://relay.kaleidoswap.com',
  'wss://relay.layer.systems',
  'wss://relay.nostr.blockhenge.com',
  'wss://relay.nostr.dev.br',
  'wss://relay.nostrmap.net',
  'wss://relay.novospes.com',
  'wss://relay.piazza.today',
  'wss://relay.routstr.com',
  'wss://testr.nymble.world',
];

/**
 * The dedicated voice signaling server, or '' when there isn't one.
 *
 * A URL that points at the API is not a voice server: the API is a
 * serverless HTTP endpoint and cannot answer a Socket.IO handshake — it
 * answers with the web app's own HTML, which the socket client rejects.
 * Treating that as "no voice server" matters: otherwise every session waits
 * on a connection that can never succeed before falling back.
 */
export function resolveVoiceServerUrl(): string {
  const signaling = ((import.meta.env.VITE_VOICE_SIGNALING_URL as string | undefined) ?? '')
    .trim()
    .replace(/\/$/, '');
  const api = ((import.meta.env.VITE_API_URL as string | undefined) ?? '')
    .trim()
    .replace(/\/$/, '');

  if (!signaling) return '';
  if (api && signaling === api) return '';
  return signaling;
}
