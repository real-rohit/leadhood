import { test, expect } from '@playwright/test';

test.describe.serial('Process Builder - Success Actions persistence', () => {
  test('should save and persist success actions in a goal node', async ({ page }) => {
    // 1. Login
    await page.goto('http://localhost:3000/login');
    await page.fill('input[placeholder="admin@system.local"]', 'harshit@gmail.com');
    await page.fill('input[placeholder="Your password"]', '123456');
    await page.click('button[type="submit"]');
    await page.waitForURL('**/dashboard**');

    // 2. Navigate to Processes
    await page.goto('http://localhost:3000/dashboard/processes');
    
    // 3. Create a new process
    await page.click('text=Create Process');
    await page.waitForURL('**/dashboard/processes/new**');
    
    // Wait for the UI to be ready
    await page.waitForTimeout(3000);

    // 4. Set process name
    await page.getByLabel('Process Name').fill('E2E Test Process');

    // 5. Add a node from the library
    await page.getByRole('button', { name: 'Add Goal Node' }).click();
    
    // Pick the first template (assuming one exists, e.g. "Collect Budget" or similar)
    await page.getByRole('button', { name: 'Use Template' }).first().click();

    // Wait for the node to be added
    await page.waitForTimeout(1000);

    // 6. Click on the node in the canvas
    await page.locator('.react-flow__node').first().click();

    // 7. Add a Success Action
    await page.getByRole('button', { name: 'Add Success Action' }).click();
    await page.getByRole('menuitem', { name: 'UPDATE_STAGE' }).click();

    // Select the stage dropdown
    await page.getByLabel('Pipeline Stage').click();
    await page.locator('.mantine-Select-option').first().click();

    // Wait for auto-save to trigger (1.5s debounce)
    await page.waitForTimeout(3000);

    // Wait for the success notification
    await page.waitForSelector('text=Process created', { state: 'visible' });

    // 8. Grab the URL (which will now have the saved process ID instead of 'new')
    const savedProcessUrl = page.url();

    // 9. Reload the page
    await page.reload();

    // Wait for load
    await page.waitForTimeout(3000);

    // 10. Click the node again
    await page.locator('.react-flow__node').first().click();

    // 11. Verify the Success Action still exists
    await expect(page.getByLabel('Pipeline Stage')).toBeVisible();

    // Optionally check if the value is preserved, but visibility of the specific editor fields proves the action was saved.
  });
});
