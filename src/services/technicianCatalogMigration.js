'use strict';

function remapCatalogArray(values, from, to, normalize) {
  if (!Array.isArray(values)) return { values, changed: false, replacements: 0 };
  const fromKey = normalize(from);
  if (!fromKey) return { values, changed: false, replacements: 0 };
  let replacements = 0;
  const next = values.map(value => {
    if (normalize(value) !== fromKey) return value;
    replacements += 1;
    return to;
  });
  return { values: next, changed: replacements > 0, replacements };
}

async function migrateTechnicianCatalogValue({ Fanni, field, from, to, normalize }) {
  if (!Fanni || !['specialties', 'areas'].includes(field) || typeof normalize !== 'function') {
    throw new TypeError('Technician catalog migration dependencies are invalid');
  }
  const fromKey = normalize(from);
  if (!fromKey || !to || normalize(from) === normalize(to)) {
    return { updatedTechnicians: 0, replacements: 0 };
  }
  const technicians = await Fanni.find({ role: 'fanni' })
    .select('_id specialties areas pendingProfileChange')
    .lean();
  const operations = [];
  let updatedTechnicians = 0;
  let replacements = 0;

  for (const technician of technicians) {
    const set = {};
    let changed = false;
    const current = remapCatalogArray(technician[field], from, to, normalize);
    if (current.changed) {
      set[field] = current.values;
      replacements += current.replacements;
      changed = true;
    }

    const pending = technician.pendingProfileChange || {};
    const pendingValues = remapCatalogArray(pending[field], from, to, normalize);
    if (pendingValues.changed) {
      set['pendingProfileChange.' + field] = pendingValues.values;
      replacements += pendingValues.replacements;
      changed = true;
    }
    const beforeValues = remapCatalogArray(pending.before && pending.before[field], from, to, normalize);
    if (beforeValues.changed) {
      set['pendingProfileChange.before.' + field] = beforeValues.values;
      replacements += beforeValues.replacements;
      changed = true;
    }
    if (changed) {
      operations.push({ updateOne: { filter: { _id: technician._id, role: 'fanni' }, update: { $set: set } } });
      updatedTechnicians += 1;
    }
  }

  if (operations.length) await Fanni.bulkWrite(operations, { ordered: true });
  return { updatedTechnicians, replacements };
}

module.exports = { remapCatalogArray, migrateTechnicianCatalogValue };
