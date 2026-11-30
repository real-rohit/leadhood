import { APIRequestContext, expect, Page } from '@playwright/test';
import { authHeaders, E2E } from './e2e-env';

export type E2ESession = {
  accessToken: string;
  refreshToken?: string;
  organizationId: string;
  userId: string;
  email: string;
};

export async function loginApi(
  request: APIRequestContext,
): Promise<E2ESession> {
  if (!process.env.E2E_EMAIL || !process.env.E2E_PASSWORD) {
    console.warn(
      '[e2e] Using default credentials. Set E2E_EMAIL / E2E_PASSWORD if login fails against a synced prod DB.',
    );
  }

  const loginRes = await request.post(`${E2E.apiBase}/auth/login`, {
    data: { email: E2E.email, password: E2E.password },
  });
  expect(
    loginRes.ok(),
    `Login failed (${loginRes.status()}). Set E2E_EMAIL and E2E_PASSWORD to a real local user. Body: ${await loginRes.text()}`,
  ).toBeTruthy();
  const loginData = await loginRes.json();
  const accessToken = loginData.accessToken as string;
  expect(accessToken).toBeTruthy();

  const meRes = await request.get(`${E2E.apiBase}/auth/me`, {
    headers: authHeaders(accessToken),
  });
  expect(meRes.ok()).toBeTruthy();
  const me = await meRes.json();
  const organizationId =
    me.organizationId || me.organization?.id || loginData.user?.organizationId;
  const userId = me.id || loginData.user?.id;
  expect(organizationId).toBeTruthy();
  expect(userId).toBeTruthy();

  return {
    accessToken,
    refreshToken: loginData.refreshToken,
    organizationId,
    userId,
    email: E2E.email,
  };
}

/** Inject JWT into browser localStorage so dashboard pages work. */
export async function loginUi(page: Page, session: E2ESession): Promise<void> {
  await page.goto(`${E2E.webBase}/login`);
  await page.evaluate(
    ({ accessToken, refreshToken, organizationId }) => {
      localStorage.setItem('accessToken', accessToken);
      if (refreshToken) localStorage.setItem('refreshToken', refreshToken);
      localStorage.setItem('organizationId', organizationId);
    },
    session,
  );
  await page.goto(`${E2E.webBase}/dashboard`);
  await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
}
