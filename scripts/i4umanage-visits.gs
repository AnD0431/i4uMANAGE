// Add this file to the existing document Apps Script project.
// In doPost, AFTER verifying the token, call this handler for source "visits".
// if (body.source === 'visits') return i4uVisitMetrics_(body);
function i4uVisitMetrics_(body) {
  function reply(data) {
    return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
  }
  var lock = LockService.getScriptLock();
  var writing = body.event === 'visit';
  if (body.source !== 'visits' || (!writing && body.event !== 'read') ||
      (writing && (typeof body.visitId !== 'string' || !/^[A-Za-z0-9_-]{16,48}$/.test(body.visitId)))) {
    return reply({success:false});
  }
  try {
    // Use one locked read-modify-write for all visitors, including concurrent requests.
    if (writing && !lock.tryLock(5000)) return reply({success:false});
    var props = PropertiesService.getScriptProperties();
    var key = 'I4U_VISITS_V1';
    var saved = props.getProperty(key);
    var state = saved === null ? {total:0, recent:[]} : JSON.parse(saved);
    if (!Number.isSafeInteger(state.total) || state.total < 0 || !Array.isArray(state.recent)) {
      return reply({success:false});
    }
    // Keep recorded visits separate from the opening balance. Persist the
    // adjustment with the first new visit under the same script lock.
    var openingBalance = 1589;
    if (state.openingAdjustment === undefined) {
      state.openingAdjustment = Math.max(0, openingBalance - state.total);
    }
    if (!Number.isSafeInteger(state.openingAdjustment) || state.openingAdjustment < 0 ||
        !Number.isSafeInteger(state.total + state.openingAdjustment)) {
      return reply({success:false});
    }
    if (writing && state.recent.indexOf(body.visitId) === -1) {
      if (!Number.isSafeInteger(state.total + state.openingAdjustment + 1)) return reply({success:false});
      state.total += 1;
      // Keep a bounded replay window without storing visitor profiles.
      state.recent = state.recent.slice(-127);
      state.recent.push(body.visitId);
      props.setProperty(key, JSON.stringify(state));
    }
    return reply({success:true, totalVisits:state.total + state.openingAdjustment});
  } catch (error) {
    return reply({success:false});
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}
