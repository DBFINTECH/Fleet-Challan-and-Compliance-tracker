import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEmailDigest,
  createDefaultAlertConfig,
  dispatchToRecipients,
  evaluateExpiryAlerts,
  getSmtpConfigDetails,
  makeExpiryAlertKey,
  normalizeEmailAddress,
  normalizeWhatsAppPhone,
  pruneRenewedTrackers,
} from '../alertNotifier.ts';
import type { ExpiryReminderTracker, Vehicle } from '../../src/types/fleet.ts';

function makeVehicle(regNo: string, rto: Vehicle['rto']): Vehicle {
  return {
    sno: 1,
    regNo,
    yearMfg: 2023,
    chassisNo: 'MAT12345678901234',
    engineNo: 'ENG1234567890',
    regDate: '01/01/2023',
    stateCode: 'MP',
    rtoCode: 'MP-13',
    rtoName: 'Ujjain RTO',
    make: 'Tata Motors',
    lastCheckedAt: null,
    lastCheckedPortals: [],
    rto,
  };
}

test('normalizeWhatsAppPhone & normalizeEmailAddress validate and sanitize multi-recipient inputs', () => {
  assert.equal(normalizeWhatsAppPhone('9876543210'), '+919876543210');
  assert.equal(normalizeWhatsAppPhone('098765 43210'), '+919876543210');
  assert.equal(normalizeWhatsAppPhone('+91-98260-11223'), '+919826011223');
  assert.equal(normalizeWhatsAppPhone('+1 (415) 555-0199'), '+14155550199');
  assert.equal(normalizeWhatsAppPhone('12345'), null);
  assert.equal(normalizeWhatsAppPhone('abc1234567'), null);

  assert.equal(normalizeEmailAddress(' Fleet@Company.COM '), 'fleet@company.com');
  assert.equal(normalizeEmailAddress('bad-email'), null);
  assert.equal(normalizeEmailAddress('user@example.com\r\nBcc:evil@x.com'), null);
});

test('evaluateExpiryAlerts triggers at 30 days prior, repeats every 7 days, and clears once renewed', () => {
  const now = new Date('2026-06-01T08:00:00.000Z');
  const config = createDefaultAlertConfig(); // leadDays=30, repeatEveryDays=7

  const vehicle = makeVehicle('MP-13-H-9399', {
    fitnessValidUpto: '2026-07-01', // exactly 30 days away -> alert due
    taxValidUpto: '2026-07-02', // 31 days away -> NOT yet in 30d window
    permitValidUpto: '2026-05-27', // expired 5 days ago -> alert due
    insuranceValidUpto: '2027-01-15', // far future -> not due
    pucValidUpto: '2026-06-15', // 14 days away -> alert due
  });

  // Day 0: first evaluation (no reminders sent yet)
  const initial = evaluateExpiryAlerts([vehicle], config, {}, now);
  assert.equal(initial.length, 3);
  assert.deepEqual(
    initial.map((i) => i.docKey),
    ['permitValidUpto', 'pucValidUpto', 'fitnessValidUpto'],
  );
  assert.ok(initial.every((i) => i.reminderDueNow && i.reminderNumber === 1));

  // Simulate sending reminder #1 on 2026-06-01
  const fitnessKey = makeExpiryAlertKey('MP-13-H-9399', 'fitnessValidUpto');
  const trackers: Record<string, ExpiryReminderTracker> = {
    [fitnessKey]: {
      key: fitnessKey,
      vehicleRegNo: 'MP-13-H-9399',
      docKey: 'fitnessValidUpto',
      trackedExpiryDate: '2026-07-01',
      firstRemindedAt: '2026-06-01T08:00:00.000Z',
      lastRemindedAt: '2026-06-01T08:00:00.000Z',
      nextReminderAt: '2026-06-08T08:00:00.000Z',
      reminderCount: 1,
      lastChannel: ['whatsapp', 'email'],
    },
  };

  // 6 days later (2026-06-07): Fitness should NOT be due yet
  const day6 = evaluateExpiryAlerts([vehicle], config, trackers, new Date('2026-06-07T08:00:00.000Z'));
  const fitnessDay6 = day6.find((i) => i.docKey === 'fitnessValidUpto');
  assert.ok(fitnessDay6);
  assert.equal(fitnessDay6.reminderDueNow, false);
  assert.equal(fitnessDay6.reminderCount, 1);

  // 7 days later (2026-06-08): Fitness MUST become due again as Reminder #2
  const day7 = evaluateExpiryAlerts([vehicle], config, trackers, new Date('2026-06-08T08:00:00.000Z'));
  const fitnessDay7 = day7.find((i) => i.docKey === 'fitnessValidUpto');
  assert.ok(fitnessDay7);
  assert.equal(fitnessDay7.reminderDueNow, true);
  assert.equal(fitnessDay7.reminderNumber, 2);

  // Now renew Fitness to 2027-07-01: tracker is pruned and Fitness disappears from active alerts
  const renewedVehicle: Vehicle = {
    ...vehicle,
    rto: { ...vehicle.rto, fitnessValidUpto: '2027-07-01' },
  };
  const pruned = pruneRenewedTrackers([renewedVehicle], config, trackers, new Date('2026-06-08T08:00:00.000Z'));
  assert.equal(pruned[fitnessKey], undefined);

  const afterRenewal = evaluateExpiryAlerts(
    [renewedVehicle],
    config,
    pruned,
    new Date('2026-06-08T08:00:00.000Z'),
  );
  assert.equal(
    afterRenewal.find((i) => i.docKey === 'fitnessValidUpto'),
    undefined,
  );
});

test('buildEmailDigest escapes HTML characters safely', () => {
  const config = createDefaultAlertConfig();
  const digest = buildEmailDigest(
    [
      {
        key: 'MP-13-H-9399::fitnessValidUpto',
        vehicleRegNo: 'MP-13-H-9399<script>',
        rtoName: 'Ujjain RTO',
        docKey: 'fitnessValidUpto',
        docLabel: 'Fitness Certificate',
        validUpto: '2026-07-01',
        daysRemaining: 10,
        severity: 'upcoming',
        reminderDueNow: true,
        reminderNumber: 1,
        reminderCount: 0,
        lastRemindedAt: null,
        nextReminderAt: null,
      },
    ],
    config,
  );

  assert.ok(!digest.html.includes('<script>'));
  assert.ok(digest.html.includes('&lt;script&gt;'));
});

test('dispatchToRecipients directly invokes SMTP for enabled email recipients and returns exact error when SMTP vars are missing', async () => {
  const prevEnv = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ALERT_EMAIL_FROM: process.env.ALERT_EMAIL_FROM,
  };
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
  delete process.env.RESEND_API_KEY;
  delete process.env.ALERT_EMAIL_FROM;

  try {
    const config = createDefaultAlertConfig();
    const res = await dispatchToRecipients({
      items: [],
      config,
      whatsappRecipients: [],
      emailRecipients: [
        {
          id: 'em-1',
          label: 'SBT Logistics Service',
          email: 'harjeetgs.hs@gmail.com',
          enabled: true,
        },
      ],
      isTest: true,
    });

    assert.equal(res.sentCount, 0);
    assert.equal(res.failedCount, 1);
    assert.equal(res.manualReadyCount, 0);
    assert.equal(res.deliveries.length, 1);
    assert.equal(res.deliveries[0].destination, 'harjeetgs.hs@gmail.com');
    assert.equal(res.deliveries[0].status, 'failed');
    assert.equal(res.deliveries[0].provider, 'smtp');
    assert.ok(
      res.deliveries[0].error?.includes('SMTP_HOST') &&
        res.deliveries[0].error?.includes('SMTP_USER') &&
        res.deliveries[0].error?.includes('SMTP_PASS'),
    );

    // Gmail SMTP host auto-inference & 16-char App Password space stripping
    process.env.SMTP_USER = 'harjeetgs.hs@gmail.com';
    process.env.SMTP_PASS = 'abcd efgh ijkl mnop';
    const smtpCfg = getSmtpConfigDetails();
    assert.equal(smtpCfg.host, 'smtp.gmail.com');
    assert.equal(smtpCfg.pass, 'abcdefghijklmnop');
    assert.equal(smtpCfg.configured, true);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
