import { expect, type Page } from '@playwright/test';

export interface RegisteredUser {
  name: string;
  email: string;
  password: string;
}

export async function registerAndLogin(page: Page): Promise<RegisteredUser> {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const user: RegisteredUser = {
    name: `E2E User ${unique}`,
    email: `e2e-${unique}@example.com`,
    password: 'StrongPassword123!',
  };

  await page.goto('/register');
  await page.getByTestId('register-name').fill(user.name);
  await page.getByTestId('register-email').fill(user.email);
  await page.getByTestId('register-password').fill(user.password);
  await page.getByTestId('register-submit').click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('kpi-opportunities')).toBeVisible();

  return user;
}
