// The draft of a case day: what tapping ① shows before the user confirms.
//
// The rule (2026-12-01): nothing is recorded until ✓, so a mis-tapped ① or a
// Back leaves no day behind. The server answers `POST /checkin {draft:true}`
// with the day the confirm WOULD open (the previous day's rows, at their
// closing) and writes nothing. This module holds the two steps that screen
// needs, so the day screen keeps to rendering.
import { api } from "../../api.js";
import { t } from "../../i18n.js";

// ✓ on a draft: the real check-in, then the move to `check_in` (selling), the
// same pair "Confirm check-in" makes on a day that exists.
//   -> {ok:true, alreadyCheckedIn} when another device confirmed it first
//   -> {ok:false, error, openDate?} when the server refuses; nothing half-made
export async function confirmDraft(deskId, date, changes = []) {
  let res;
  try {
    // Someone else confirmed it first: alreadyCheckedIn — the caller shows the
    // real day instead of a draft.
    res = await api.checkIn(deskId, date);
  } catch (error) {
    return { ok: false, error, openDate: error?.data?.openDate ?? null };
  }
  if (res?.alreadyCheckedIn) return { ok: true, alreadyCheckedIn: true };
  try {
    if (changes.length) await api.saveChanges(deskId, { date, changes });
    await api.transitionDesk(deskId, { date, toStatus: "check_in" });
  } catch (error) {
    // The day exists now (opening) but the confirm did not land: the caller
    // reloads, so the screen shows the real step. The day is recoverable.
    return { ok: false, error, dayCreated: true };
  }
  return { ok: true, alreadyCheckedIn: false };
}

// The message the user sees for a refused draft confirm.
export function draftErrorText(error) {
  return error?.message || t("err.SERVER_ERROR");
}
