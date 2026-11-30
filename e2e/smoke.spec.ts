import { test, expect, type Page, type Route } from '@playwright/test';

/** Simula PostgREST: inserts devuelven la fila enviada; RPCs devuelven lo mínimo que la UI espera. */
async function mockSupabase(page: Page) {
  await page.route('**/rest/v1/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const now = new Date().toISOString();
    if (req.method() === 'POST' && url.pathname.endsWith('/rpc/complete_item')) {
      const body = req.postDataJSON() as { p_item: string; p_actual_cents?: number };
      return route.fulfill({
        json: { id: body.p_item, done_at: now, price_actual_cents: body.p_actual_cents ?? null },
      });
    }
    if (req.method() === 'POST') {
      const raw = req.postDataJSON() as Record<string, unknown> | Record<string, unknown>[];
      const rows = (Array.isArray(raw) ? raw : [raw]).map((r) => ({ created_at: now, updated_at: now, ...r }));
      const single = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
      return route.fulfill({ status: 201, json: single ? rows[0] : rows });
    }
    // Lecturas de refresco: no cambian nada (la cache ya tiene el estado optimista).
    return route.fulfill({ status: 503, json: { message: 'offline in e2e' } });
  });
}

test.beforeEach(async ({ page }) => {
  await mockSupabase(page);
});

test('navega entre las 4 secciones', async ({ page }) => {
  await page.goto('/preview.html?screen=now');
  await expect(page.getByRole('heading', { name: 'Nuestra casa' })).toBeVisible();
  for (const [tab, heading] of [
    ['Pendientes', 'Pendientes'],
    ['Dinero', 'Dinero'],
    ['Regalos', 'Regalos'],
    ['Ahora', 'Nuestra casa'],
  ] as const) {
    await page.getByRole('navigation', { name: 'Secciones' }).getByRole('link', { name: tab }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
});

test('captura rápida crea una compra urgente con precio', async ({ page }) => {
  await page.goto('/preview.html?screen=items');
  const input = page.getByPlaceholder('Cuna $4500 !urgente @cuarto');
  await input.fill('Cuna $4,500 !urgente @"cuarto niños"');
  await expect(page.getByText('$4,500', { exact: true })).toBeVisible(); // chip de vista previa
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Marcar "Cuna" como hecho' })).toBeVisible();
  await expect(page.getByText('Compra · cuarto niños · $4,500')).toBeVisible();
  await expect(page.getByText('No se guardó')).toHaveCount(0);
});

test('completar una compra resta de la bolsa', async ({ page }) => {
  await page.goto('/preview.html?screen=items');
  await page.getByRole('button', { name: 'Marcar "Protectores de enchufes" como hecho' }).click();
  const confirm = page.getByRole('button', { name: 'Restar $350 de Bebé' });
  await expect(confirm).toBeVisible();
  await confirm.click();
  await expect(page.getByRole('button', { name: 'Marcar "Protectores de enchufes" como pendiente' })).toBeVisible();
  await expect(page.getByText('No se guardó')).toHaveCount(0);
});

test('Gasté $1,200 actualiza saldo y movimientos', async ({ page }) => {
  await page.goto('/preview.html?screen=budget');
  await expect(page.getByText('$38,450')).toBeVisible();
  await page.getByRole('button', { name: 'Gasté' }).click();
  await page.getByRole('button', { name: '+1,000' }).click(); // atajo suma
  await page.getByRole('button', { name: '+100' }).click();
  await page.getByRole('button', { name: '+100' }).click();
  await page.getByPlaceholder('¿En qué? (opcional)').fill('Pañales');
  await page.getByRole('button', { name: 'Restar $1,200' }).click();
  await expect(page.getByText('$37,250')).toBeVisible();
  await expect(page.getByText('Pañales')).toBeVisible();
  await expect(page.getByText('No se guardó')).toHaveCount(0);
});

test('el teclado concatena dígitos y borra', async ({ page }) => {
  await page.goto('/preview.html?screen=budget');
  await page.getByRole('button', { name: 'Agregué' }).click();
  for (const k of ['5', '0', '0', '0']) await page.getByRole('button', { name: k, exact: true }).click();
  await page.getByRole('button', { name: 'Borrar' }).click();
  await expect(page.getByRole('button', { name: 'Sumar $500' })).toBeVisible();
});

test('un guardado fallido se revierte y avisa', async ({ page }) => {
  await page.unroute('**/rest/v1/**');
  await page.route('**/rest/v1/**', (r) => r.fulfill({ status: 500, json: { message: 'boom' } }));
  await page.goto('/preview.html?screen=budget');
  await page.getByRole('button', { name: 'Agregué' }).click();
  await page.getByRole('button', { name: '+500' }).click();
  await page.getByRole('button', { name: 'Sumar $500' }).click();
  await expect(page.getByText('No se guardó. Revisa tu conexión.')).toBeVisible();
  await expect(page.getByText('$38,450')).toBeVisible();
});

test('próximos: crear cita para hoy desde Ahora', async ({ page }) => {
  await page.goto('/preview.html?screen=now');
  await page.getByRole('button', { name: 'Cita' }).click();
  await page.getByPlaceholder('Visita del plomero').fill('Comprar pañales');
  await page.getByLabel('Hora').fill('21:00');
  await page.getByRole('button', { name: 'Agregar a la agenda' }).click();
  await expect(page.getByRole('button', { name: /Comprar pañales/ }).first()).toBeVisible();
  await expect(page.getByText('No se guardó')).toHaveCount(0);
});

test('login: contraseña incorrecta muestra error en español', async ({ page }) => {
  await page.route('**/auth/v1/token**', (r) =>
    r.fulfill({
      status: 400,
      json: { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' },
    }),
  );
  await page.goto('/preview.html?screen=login');
  await page.getByLabel('Correo').fill('odin@example.com');
  await page.getByLabel('Contraseña', { exact: true }).fill('incorrecta');
  await page.getByRole('button', { name: 'Entrar', exact: true }).last().click();
  await expect(page.getByRole('alert')).toHaveText('Correo o contraseña incorrectos.');
});

test('login: crear cuenta exige 8 caracteres y avisa si falta desactivar Confirm email', async ({ page }) => {
  await page.route('**/auth/v1/signup**', (r) =>
    r.fulfill({ json: { id: 'u1', email: 'p@example.com', identities: [{ id: 'x' }] } }),
  );
  await page.goto('/preview.html?screen=login');
  await page.getByRole('radio', { name: 'Crear cuenta' }).click();
  await page.getByLabel('Correo').fill('p@example.com');
  await page.getByLabel('Contraseña', { exact: true }).fill('corta');
  const submit = page.getByRole('button', { name: 'Crear cuenta' }).last();
  await expect(submit).toBeDisabled();
  await page.getByLabel('Contraseña', { exact: true }).fill('suficiente123');
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('Confirm email');
});

/** Arrastre horizontal con el mouse (Playwright no simula swipe táctil en Chromium de escritorio). */
async function swipe(page: Page, locator: ReturnType<Page['locator']>, dir: -1 | 1) {
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = await locator.boundingBox();
  if (!box) throw new Error('sin caja');
  const y = box.y + box.height / 2;
  const x0 = box.x + box.width * (dir < 0 ? 0.55 : 0.3); // lejos del botón + flotante
  await page.mouse.move(x0, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x0 + dir * i * 16, y);
  await page.mouse.up();
}
const swipeLeft = (page: Page, l: ReturnType<Page['locator']>) => swipe(page, l, -1);

/** PATCH a items responde con lo enviado (para mutaciones optimistas). */
async function echoItemPatch(page: Page) {
  await page.route('**/rest/v1/items*', (r) =>
    r.request().method() === 'PATCH'
      ? r.fulfill({
          json: {
            id: new URL(r.request().url()).searchParams.get('id')?.replace('eq.', ''),
            ...(r.request().postDataJSON() as object),
          },
        })
      : r.fallback(),
  );
}
const sectionOf = (page: Page, name: RegExp) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name }) });

test.describe('mejoras v1.1', () => {
  test.use({ hasTouch: false, isMobile: false });

  test('deslizar elimina un pendiente y Deshacer lo regresa', async ({ page }) => {
    await page.route('**/rest/v1/items*', (r) =>
      r.request().method() === 'DELETE' ? r.fulfill({ status: 204, body: '' }) : r.fallback(),
    );
    await page.goto('/preview.html?screen=items');
    const card = page.getByRole('button', { name: 'Marcar "Cambiador" como hecho' });
    await expect(card).toBeVisible();
    await swipeLeft(page, page.getByLabel(/^Cambiador\. Desliza/));
    await expect(card).toHaveCount(0);
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await expect(card).toBeVisible();
    await expect(page.getByText('No se guardó')).toHaveCount(0);
  });

  test('sin Arreglos: filtros Todo/Compras/Tareas y el editor solo ofrece Compra/Tarea', async ({ page }) => {
    await page.goto('/preview.html?screen=items');
    const filtros = page.getByRole('radiogroup', { name: 'Filtrar por tipo' });
    await expect(filtros.getByRole('radio')).toHaveText(['Todo', 'Compras', 'Tareas']);
    await filtros.getByRole('radio', { name: 'Tareas' }).click();
    await expect(page.getByText('Asegurar muebles a la pared')).toBeVisible();
    await expect(page.getByText('Lámpara de noche')).toHaveCount(0); // es compra
    await expect(page.getByText(/Arreglo/)).toHaveCount(0);
    await page.getByText('Asegurar muebles a la pared').click();
    await expect(page.getByRole('radiogroup', { name: 'Tipo', exact: true }).getByRole('radio')).toHaveText([
      'Compra',
      'Tarea',
    ]);
  });

  test('reordenar con teclado mueve el pendiente', async ({ page }) => {
    await page.route('**/rest/v1/items*', (r) =>
      r.request().method() === 'PATCH'
        ? r.fulfill({
            json: {
              id: new URL(r.request().url()).searchParams.get('id')?.replace('eq.', ''),
              ...(r.request().postDataJSON() as object),
            },
          })
        : r.fallback(),
    );
    await page.goto('/preview.html?screen=items');
    const urgentes = page.locator('section').filter({ has: page.getByRole('heading', { name: /Urgente/ }) });
    const titles = () => urgentes.locator('.truncate.text-\\[15px\\]').allInnerTexts();
    const before = await titles();
    const handle = page.getByRole('button', { name: `Mover "${before[0]}" (reordenar o cambiar de prioridad)` });
    await handle.focus();
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(250);
    await page.keyboard.press('Space');
    await expect.poll(titles).toEqual([before[1], before[0], ...before.slice(2)]);
  });

  test('deslizar a la derecha marca urgente y el pendiente cambia de sección', async ({ page }) => {
    await echoItemPatch(page);
    await page.goto('/preview.html?screen=items');
    await swipe(page, page.getByLabel(/^Cambiador\. Desliza/), 1);
    await expect(sectionOf(page, /Urgente/).getByText('Cambiador')).toBeVisible();
    await expect(page.getByText(/→ Urgente/)).toBeVisible();
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await expect(sectionOf(page, /Urgente/).getByText('Cambiador')).toHaveCount(0);
  });

  test('con teclado se puede llevar un pendiente a otra prioridad', async ({ page }) => {
    await echoItemPatch(page);
    await page.goto('/preview.html?screen=items');
    const urg = sectionOf(page, /Urgente/);
    const last = (await urg.locator('.truncate.text-\\[15px\\]').allInnerTexts()).at(-1) ?? '';
    await page.getByRole('button', { name: `Mover "${last}" (reordenar o cambiar de prioridad)` }).focus();
    await page.keyboard.press('Space');
    await page.waitForTimeout(150);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(250);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(250);
    await page.keyboard.press('Space');
    await expect(urg.getByText(last, { exact: true })).toHaveCount(0);
    await expect(sectionOf(page, /Pronto/).getByText(last, { exact: true })).toBeVisible();
  });

  test('festeja al completar todo lo urgente (no al quitar la marca)', async ({ page }) => {
    await echoItemPatch(page);
    await page.goto('/preview.html?screen=items');
    await swipe(page, page.getByLabel(/^Protectores de enchufes\. Desliza/), 1);
    await expect(page.getByText(/→ Pronto/)).toBeVisible();
    await expect(page.getByText('¡Todo lo urgente listo!')).toHaveCount(0);
    await page.getByRole('button', { name: 'Marcar "Asegurar muebles a la pared" como hecho' }).click();
    await expect(page.getByText('¡Todo lo urgente listo!')).toHaveCount(0);
    await page.getByRole('button', { name: 'Marcar "Revisar calentador" como hecho' }).click();
    await expect(page.getByText('¡Todo lo urgente listo!')).toBeVisible();
  });

  test('Ahora muestra solo lo de hoy y una línea de presupuesto', async ({ page }) => {
    await page.goto('/preview.html?screen=now');
    const hoy = page.getByRole('region', { name: 'Hoy' });
    await expect(hoy).toBeVisible();
    await expect(hoy.getByText('Asegurar muebles a la pared')).toBeVisible();
    await expect(page.getByRole('img', { name: /Casa lista al \d+%/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Dinero · Bebé/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Próximos' })).toBeVisible();
  });

  test('toggle día/noche cambia el tema y se recuerda', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/preview.html?screen=now');
    await page.getByRole('button', { name: 'Cambiar a modo noche' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: 'Cambiar a modo día' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('editar movimiento y eliminar bolsa con confirmación', async ({ page }) => {
    await page.route('**/rest/v1/budget_movements*', (r) =>
      r.request().method() === 'PATCH'
        ? r.fulfill({ json: { ...(r.request().postDataJSON() as object), id: 'm4', budget_id: 'b-bebe' } })
        : r.fallback(),
    );
    await page.route('**/rest/v1/budgets*', (r) =>
      r.request().method() === 'DELETE' ? r.fulfill({ status: 204, body: '' }) : r.fallback(),
    );
    await page.goto('/preview.html?screen=budget');
    await page.getByRole('button', { name: /Pintura cuarto/ }).click();
    const monto = page.getByLabel('Monto', { exact: true });
    await monto.fill('2000');
    await page.getByRole('button', { name: 'Guardar −$2,000' }).click();
    await expect(page.getByText('$38,300')).toBeVisible(); // $38,450 − $150 de diferencia
    await page.getByRole('button', { name: 'Editar o eliminar la bolsa Bebé' }).click();
    await page.getByRole('button', { name: 'Eliminar bolsa' }).click();
    await expect(page.getByText(/No se puede deshacer/)).toBeVisible();
    await page.getByRole('button', { name: 'Eliminar definitivamente' }).click();
    await expect(page.getByText('Disponible en Arreglos casa')).toBeVisible();
    await expect(page.getByText('No se guardó')).toHaveCount(0);
  });
});

test('quien está solo puede unirse al hogar de su pareja (con aviso si pierde datos)', async ({ page }) => {
  let called = false;
  await page.route('**/rest/v1/rpc/switch_household', (r) => {
    called = true;
    return r.fulfill({ json: 'h-pareja' });
  });
  await page.goto('/preview.html?screen=now&solo=1');
  await page.getByRole('button', { name: 'Hogar y ajustes' }).click();
  await expect(page.getByRole('heading', { name: '¿Tu pareja ya tiene un hogar en Lola?' })).toBeVisible();
  await page.getByLabel('Código de invitación').fill('abcd2345');
  await page.getByRole('button', { name: 'Unirme a su hogar' }).click();
  await expect(page.getByText(/Tu hogar actual se borrará con 10 pendientes, 5 eventos y 8 movimientos/)).toBeVisible();
  await page.getByRole('button', { name: 'Borrar mi hogar y unirme' }).click();
  await expect.poll(() => called).toBe(true);
  await expect(page.getByText('No se guardó')).toHaveCount(0);
});

test('con 2 miembros no se ofrece cambiar de hogar', async ({ page }) => {
  await page.goto('/preview.html?screen=now');
  await page.getByRole('button', { name: 'Hogar y ajustes' }).click();
  await expect(page.getByRole('heading', { name: 'Invitar a tu pareja' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '¿Tu pareja ya tiene un hogar en Lola?' })).toHaveCount(0);
});

test('el número del ícono = urgentes sin hacer y baja al completar uno', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __badge: number[] };
    w.__badge = [];
    Object.defineProperty(navigator, 'setAppBadge', { value: (n: number) => (w.__badge.push(n), Promise.resolve()) });
    Object.defineProperty(navigator, 'clearAppBadge', { value: () => (w.__badge.push(0), Promise.resolve()) });
  });
  await page.route('**/rest/v1/rpc/complete_item', (r) =>
    r.fulfill({
      json: { id: (r.request().postDataJSON() as { p_item: string }).p_item, done_at: new Date().toISOString() },
    }),
  );
  await page.goto('/preview.html?screen=items');
  const last = () => page.evaluate(() => (window as unknown as { __badge: number[] }).__badge.at(-1));
  await expect.poll(last).toBe(3);
  await page.getByRole('button', { name: 'Marcar "Asegurar muebles a la pared" como hecho' }).click();
  await expect.poll(last).toBe(2);
});
