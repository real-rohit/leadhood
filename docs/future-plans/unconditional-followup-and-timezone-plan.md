# Unconditional Follow-Up & Timezone-Aware DND Plan

This document outlines the proposed design and implementation plan for the autonomous CRM follow-up lifecycle and timezone-aware scheduling engine.

---

## 1. Goal & Objectives
* **Zero Leakage:** No active lead should ever go cold (at least one baseline touchpoint every 48 hours).
* **High Responsiveness:** "Hot" priority leads should be auto-nudged in a tight window (e.g., 10 mins).
* **Respectful Communication:** Never message a lead outside of their local working hours (DND window).
* **Autopilot Status Transition:** Bring leads to a definitive pipeline state (`Won` or `Lost`) automatically based on activity.

---

## 2. Architecture & Design

### Phase 1: Unconditional Safety Net (48h Baseline)
* **Mechanism:** Daily Cron job run at 09:00 AM (Organization Timezone).
* **Query:** 
  ```sql
  SELECT leads.id, leads.conversation_id, leads.organization_id
  FROM leads
  LEFT JOIN lead_followups ON lead_followups.lead_id = leads.id AND lead_followups.status = 'scheduled'
  LEFT JOIN lead_stages ON leads.stage_id = lead_stages.id
  WHERE lead_stages.name NOT IN ('Won', 'Lost')
    AND leads.deleted_at IS NULL
    AND leads.updated_at < NOW() - INTERVAL '48 hours'
    AND lead_followups.id IS NULL;
  ```
* **Action:** For each matching lead, automatically insert and queue a standard "Catch Up / Status Check" follow-up.

---

### Phase 2: Dynamic Priority-Based Intervals
* **Hot Leads:** Schedule next action in **10 minutes** or **2 hours** depending on working hours.
* **Medium Leads:** Schedule next action in **24 - 48 hours**.
* **Cold Leads:** Schedule next action in **4 - 5 days**.

---

### Phase 3: Timezone Detection & DND (Do Not Disturb) Window
To prevent sending messages at inappropriate times (e.g., midnight or early morning):

1. **Timezone Resolution:**
   * Extract country code from customer phone numbers (using regex or `libphonenumber-js`).
   * Fallback to organization's default timezone if country code is not recognizable.
   
2. **Safe Window Rule:**
   * **Allowed Hours:** 09:00 AM to 08:00 PM (Customer Local Time).
   * **Weekend Rule (Optional):** Avoid sending promotional/follow-up messages on Sundays.

3. **Scheduler Shifting Logic:**
   * When calculating `dueAt` for any follow-up, convert `dueAt` to the customer's local timezone.
   * If `dueAt` is outside the Allowed Hours:
     * Shift it to **09:30 AM** on the **next business day** (or next day) in the customer's local time.
     * Convert back to UTC and persist in database / BullMQ queue.

---

### Phase 4: Autonomous Won/Lost State Machine
* **Auto-Lost Rule:**
  * Track `followup_count` in lead memory.
  * If `followup_count >= 5` and there is no customer response, change `stage_id` to the pipeline's **Lost** stage.
  * Cancel all pending scheduled follow-ups and log a system activity note.

* **Auto-Won Rule:**
  * Listen to incoming webhook messages.
  * Run a lightweight intent classifier. If confirmation markers are matched (e.g., payment confirmations, contract accepted), transition `stage_id` to the **Won** stage.

---

## 3. Implementation Steps

### Backend
1. **Add Timezone Resolver helper:** Map country codes to IANA Timezone strings.
2. **Update scheduling utility:** Implement `calculateSafeDueAt(baseDate, timezone)` shifting logic.
3. **Setup Scheduler Cron:** Create NestJS `@Cron` scheduler to process inactive leads.
4. **BullMQ Rescheduling:** Ensure rescheduling removes existing BullMQ jobs and adds new ones with correct shifted delays.

### Frontend
1. **Lead Timezone field:** Allow agents to view and edit timezone on the Lead details page.
2. **Configurable DND settings:** Allow organizations to change working hours/allowed window (e.g., 09:00 AM - 08:00 PM) in settings.
