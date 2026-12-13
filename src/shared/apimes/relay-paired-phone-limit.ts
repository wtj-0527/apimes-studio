// APIMes fork layer: the relay refuses a phone's relay credential once the desktop's APIMes account
// holds as many live paired phones as its Studio subscription allows (cloud/apps/relay
// credentials/credential-store.ts). The desktop passes the code through `pairing.provisionRelay`;
// the phone then pairs for the same network only, as with a desktop that serves no relay.
export const RELAY_PAIRED_PHONE_LIMIT_CODE = 'paired_phone_limit'
