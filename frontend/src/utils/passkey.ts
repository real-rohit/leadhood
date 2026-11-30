import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { developersService, passkeysService, type PasskeyOptions, type PasskeyProof } from '@/services/dev-access.service';

export const passkeysSupported = () => typeof window !== 'undefined' && browserSupportsWebAuthn();

/** True when the person closed the browser's passkey sheet (not a real failure). */
export const passkeyCancelled = (e: unknown) => {
  const name = (e as { name?: string })?.name;
  return name === 'NotAllowedError' || name === 'AbortError';
};

/** Make a passkey for the signed-in person and save it. */
export async function addPasskey(name?: string) {
  const { challengeId, options } = await passkeysService.registerOptions();
  const response = await startRegistration({ optionsJSON: options });
  return passkeysService.registerVerify(challengeId, response, name);
}

/** Answer server passkey options (login or confirm) with the browser's passkey sheet. */
export async function answerPasskey(o: PasskeyOptions) {
  return startAuthentication({ optionsJSON: o.options });
}

/** The CTO's passkey answer for one System Console → Developers change. */
export async function ctoPasskeyProof(): Promise<PasskeyProof> {
  const o = await developersService.confirmOptions();
  return { challengeId: o.challengeId, response: await startAuthentication({ optionsJSON: o.options }) };
}
