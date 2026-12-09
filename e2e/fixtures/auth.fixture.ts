import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

export interface RegisteredUser {
  name: string;
  email: string;
  password: string;
}

export async function registerAndLogin(page: Page): Promise<RegisteredUser> {
  const id = randomUUID();
  const user: RegisteredUser = {
    name: `E2E User ${id.slice(0, 8)}`,
    email: `e2e-${id}@test.local`,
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
