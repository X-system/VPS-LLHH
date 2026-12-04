export const controllerManaged=store=>{const b=store.get('controller-binding');return !!b&&!(b.localUsersConsent&&!b.confirmed);};
// Connectivity is an observation, not an authorization expiry. A disconnected
// controller cannot revoke a previously accepted snapshot by going offline.
export function controllerConnectionFresh(store){const b=store.get('controller-binding'),at=store.clock();return !!b?.confirmed&&!b.detaching&&Number.isSafeInteger(b.lastContact)&&at>=b.lastContact&&at-b.lastContact<120000;}
export function controllerAuthorizationValid(store){const b=store.get('controller-binding');return !b||!b.confirmed&&!!b.localUsersConsent||b.confirmed===true&&!b.detaching&&Number.isSafeInteger(b.receivedRevision)&&b.receivedRevision>0&&/^[a-f0-9]{64}$/.test(b.commandHash||'');}
