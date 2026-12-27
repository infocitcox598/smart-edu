/**
 * Smart Edu — Academic Setup Service
 * Complete local IndexedDB CRUD for academicYears, classes, sections, and groups.
 * Strictly guards against duplicates, preserves existing records, and prevents
 * accidental deletion of records that have dependent items.
 */

import { db } from '../../core/database.js';
import { generateId } from '../../core/utilities.js';
import { logActivity, ACTIVITY_TYPES } from '../../core/activity.js';

function norm(value) {
  return String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function makeErr(code, messageBn, messageEn) {
  const err = new Error(messageBn);
  err.code = code;
  err.messageBn = messageBn;
  err.messageEn = messageEn;
  return err;
}

/**
 * Loads all academic setup collections and reference counts in parallel.
 */
export async function loadAcademicSnapshot() {
  const [academicYears, classes, sections, groups, students, subjects, exams] = await Promise.all([
    db.getAll('academicYears'),
    db.getAll('classes'),
    db.getAll('sections'),
    db.getAll('groups'),
    db.getAll('students'),
    db.getAll('subjects'),
    db.getAll('exams'),
  ]);

  const sortedYears = [...academicYears].sort((a, b) => {
    if (Boolean(a.isCurrent) !== Boolean(b.isCurrent)) return a.isCurrent ? -1 : 1;
    return String(b.name || '').localeCompare(String(a.name || ''), 'en');
  });

  const sortedClasses = [...classes].sort((a, b) => {
    const oa = Number.isFinite(Number(a.order)) ? Number(a.order) : 9999;
    const ob = Number.isFinite(Number(b.order)) ? Number(b.order) : 9999;
    if (oa !== ob) return oa - ob;
    return String(a.nameBn || a.nameEn || a.name || '').localeCompare(String(b.nameBn || b.nameEn || b.name || ''), 'bn');
  });

  const sortedSections = [...sections].sort((a, b) =>
    String(a.nameBn || a.nameEn || a.name || '').localeCompare(String(b.nameBn || b.nameEn || b.name || ''), 'bn'),
  );

  const sortedGroups = [...groups].sort((a, b) =>
    String(a.nameBn || a.nameEn || a.name || '').localeCompare(String(b.nameBn || b.nameEn || b.name || ''), 'bn'),
  );

  return {
    academicYears: sortedYears,
    classes: sortedClasses,
    sections: sortedSections,
    groups: sortedGroups,
    counts: {
      students,
      subjects,
      exams,
    },
  };
}

/* =========================
   1. ACADEMIC YEARS
   ========================= */

export async function saveAcademicYear({ id = null, name, status = 'active', isCurrent = false }) {
  const cleanName = String(name ?? '').trim();
  if (!cleanName) {
    throw makeErr('REQUIRED', 'শিক্ষাবর্ষের নাম লিখুন।', 'Academic year name is required.');
  }

  const all = await db.getAll('academicYears');
  const duplicate = all.find((y) => y.id !== id && norm(y.name) === norm(cleanName));
  if (duplicate) {
    throw makeErr('DUPLICATE', `“${cleanName}” শিক্ষাবর্ষটি ইতিমধ্যে রয়েছে।`, `Academic year "${cleanName}" already exists.`);
  }

  const now = new Date().toISOString();
  const makeCurrent = Boolean(isCurrent) || all.length === 0;
  let savedRecord = null;

  await db.runTransaction('academicYears', 'readwrite', async (tx) => {
    const store = tx.objectStore('academicYears');

    if (makeCurrent) {
      for (const item of all) {
        if (item.id !== id && item.isCurrent) {
          store.put({ ...item, isCurrent: false, updatedAt: now });
        }
      }
    }

    if (id) {
      const existing = all.find((y) => y.id === id);
      if (!existing) {
        throw makeErr('NOT_FOUND', 'শিক্ষাবর্ষটি খুঁজে পাওয়া যায়নি।', 'Academic year not found.');
      }
      savedRecord = {
        ...existing,
        name: cleanName,
        status: status === 'archived' ? 'archived' : 'active',
        isCurrent: makeCurrent ? true : Boolean(existing.isCurrent),
        updatedAt: now,
      };
      store.put(savedRecord);
    } else {
      savedRecord = {
        id: generateId('ay'),
        name: cleanName,
        status: status === 'archived' ? 'archived' : 'active',
        isCurrent: makeCurrent,
        createdAt: now,
        updatedAt: now,
      };
      store.add(savedRecord);
    }
  });

  await logActivity(
    ACTIVITY_TYPES.ACADEMIC_UPDATED,
    `${id ? 'Updated' : 'Created'} academic year "${savedRecord.name}".`,
    { entity: 'academicYear', id: savedRecord.id, isCurrent: savedRecord.isCurrent },
  );

  return savedRecord;
}

export async function setActiveAcademicYear(yearId) {
  const all = await db.getAll('academicYears');
  const target = all.find((y) => y.id === yearId);
  if (!target) {
    throw makeErr('NOT_FOUND', 'শিক্ষাবর্ষটি খুঁজে পাওয়া যায়নি।', 'Academic year not found.');
  }

  const now = new Date().toISOString();
  let updatedTarget = null;

  await db.runTransaction('academicYears', 'readwrite', async (tx) => {
    const store = tx.objectStore('academicYears');
    for (const item of all) {
      if (item.id === yearId) {
        updatedTarget = { ...item, isCurrent: true, status: 'active', updatedAt: now };
        store.put(updatedTarget);
      } else if (item.isCurrent) {
        store.put({ ...item, isCurrent: false, updatedAt: now });
      }
    }
  });

  await logActivity(
    ACTIVITY_TYPES.ACADEMIC_UPDATED,
    `Switched active academic year to "${updatedTarget.name}".`,
    { entity: 'academicYear', id: updatedTarget.id },
  );

  return updatedTarget;
}

export async function deleteAcademicYear(yearId) {
  const [allYears, classes, students, exams] = await Promise.all([
    db.getAll('academicYears'),
    db.getAll('classes'),
    db.getAll('students'),
    db.getAll('exams'),
  ]);

  const target = allYears.find((y) => y.id === yearId);
  if (!target) return;

  if (allYears.length <= 1) {
    throw makeErr('ONLY_YEAR', 'অন্তত একটি শিক্ষাবর্ষ রাখতে হবে।', 'At least one academic year must remain.');
  }
  if (target.isCurrent) {
    throw makeErr('ACTIVE_YEAR', 'সক্রিয় শিক্ষাবর্ষ মুছে ফেলা যাবে না। প্রথমে অন্য একটি শিক্ষাবর্ষ সক্রিয় করুন।', 'Cannot delete the active academic year. Activate another year first.');
  }

  const linkedClasses = classes.filter((c) => c.academicYearId === yearId).length;
  const linkedStudents = students.filter((s) => s.academicYearId === yearId).length;
  const linkedExams = exams.filter((e) => e.academicYearId === yearId).length;
  if (linkedClasses > 0 || linkedStudents > 0 || linkedExams > 0) {
    throw makeErr(
      'HAS_LINKS',
      'এই শিক্ষাবর্ষের অধীনে শ্রেণি, শিক্ষার্থী বা পরীক্ষা যুক্ত রয়েছে। আগে সেগুলো সরান।',
      'This academic year has linked classes, students, or exams. Remove them first.',
    );
  }

  await db.delete('academicYears', yearId);
  await logActivity(
    ACTIVITY_TYPES.ACADEMIC_UPDATED,
    `Deleted academic year "${target.name}".`,
    { entity: 'academicYear', id: yearId },
  );
}

/* =========================
   2. CLASSES
   ========================= */

export async function saveClass({ id = null, academicYearId = '', nameBn = '', nameEn = '', code = '', order = null }) {
  const cleanBn = String(nameBn ?? '').trim();
  const cleanEn = String(nameEn ?? '').trim();
  const cleanCode = String(code ?? '').trim();

  if (!cleanBn && !cleanEn) {
    throw makeErr('REQUIRED', 'শ্রেণির বাংলা অথবা ইংরেজি নাম লিখুন।', 'Enter class name in Bengali or English.');
  }

  const all = await db.getAll('classes');
  const displayName = cleanBn || cleanEn;
  const targetYear = String(academicYearId || '').trim();

  const duplicate = all.find((c) => {
    if (c.id === id) return false;
    if (String(c.academicYearId || '') !== targetYear) return false;
    const sameBn = cleanBn && norm(c.nameBn || c.name) === norm(cleanBn);
    const sameEn = cleanEn && norm(c.nameEn || c.name) === norm(cleanEn);
    const sameCode = cleanCode && norm(c.code) === norm(cleanCode);
    return sameBn || sameEn || sameCode;
  });
  if (duplicate) {
    throw makeErr('DUPLICATE', `“${displayName}” শ্রেণি বা কোডটি ইতিমধ্যে রয়েছে।`, `Class "${displayName}" or code already exists in this academic year.`);
  }

  const now = new Date().toISOString();
  const parsedOrder = Number(order);
  const maxOrder = all.reduce((max, item) => Math.max(max, Number(item.order) || 0), 0);
  const finalOrder = Number.isFinite(parsedOrder) && parsedOrder > 0 ? Math.floor(parsedOrder) : maxOrder + 1;

  let saved;
  if (id) {
    const existing = all.find((c) => c.id === id);
    if (!existing) {
      throw makeErr('NOT_FOUND', 'শ্রেণিটি খুঁজে পাওয়া যায়নি।', 'Class not found.');
    }
    saved = {
      ...existing,
      academicYearId: targetYear,
      name: cleanBn || cleanEn,
      nameBn: cleanBn,
      nameEn: cleanEn,
      code: cleanCode,
      order: finalOrder,
      updatedAt: now,
    };
    await db.put('classes', saved);
  } else {
    saved = {
      id: generateId('cls'),
      academicYearId: targetYear,
      name: cleanBn || cleanEn,
      nameBn: cleanBn,
      nameEn: cleanEn,
      code: cleanCode,
      order: finalOrder,
      createdAt: now,
      updatedAt: now,
    };
    await db.add('classes', saved);
  }

  await logActivity(
    ACTIVITY_TYPES.ACADEMIC_UPDATED,
    `${id ? 'Updated' : 'Created'} class "${saved.nameEn || saved.nameBn}".`,
    { entity: 'class', id: saved.id },
  );

  return saved;
}

export async function reorderClass(classId, direction, academicYearFilter = '') {
  const all = await db.getAll('classes');
  const filtered = all
    .filter((c) => !academicYearFilter || c.academicYearId === academicYearFilter)
    .sort((a, b) => (Number(a.order) || 9999) - (Number(b.order) || 9999));

  const idx = filtered.findIndex((c) => c.id === classId);
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx < 0 || swapIdx < 0 || swapIdx >= filtered.length) return;

  // Normalize sequential ordering before swapping
  const now = new Date().toISOString();
  const reordered = [...filtered];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(swapIdx, 0, moved);

  await db.runTransaction('classes', 'readwrite', async (tx) => {
    const store = tx.objectStore('classes');
    reordered.forEach((item, i) => {
      store.put({ ...item, order: i + 1, updatedAt: now });
    });
  });
}

export async function deleteClass(classId) {
  const [existing, sections, students, subjects, exams] = await Promise.all([
    db.get('classes', classId),
    db.getAll('sections'),
    db.getAll('students'),
    db.getAll('subjects'),
    db.getAll('exams'),
  ]);
  if (!existing) return;

  const hasLinks =
    sections.some((s) => s.classId === classId) ||
    students.some((s) => s.classId === classId) ||
    subjects.some((s) => s.classId === classId) ||
    exams.some((e) => e.classId === classId);

  if (hasLinks) {
    throw makeErr(
      'HAS_LINKS',
      'এই শ্রেণির অধীনে শাখা, শিক্ষার্থী, বিষয় বা পরীক্ষা যুক্ত রয়েছে। আগে সেগুলো মুছুন বা সরান।',
      'This class has linked sections, students, subjects, or exams. Remove them first.',
    );
  }

  await db.delete('classes', classId);
  await logActivity(
    ACTIVITY_TYPES.ACADEMIC_UPDATED,
    `Deleted class "${existing.nameEn || existing.nameBn}".`,
    { entity: 'class', id: classId },
  );
}

/* =========================
   3. SECTIONS
   ========================= */

export async function saveSection({ id = null, classId, nameBn = '', nameEn = '', room = '', capacity = '' }) {
  const cleanClassId = String(classId ?? '').trim();
  const cleanBn = String(nameBn ?? '').trim();
  const cleanEn = String(nameEn ?? '').trim();
  const cleanRoom = String(room ?? '').trim();
  const capNum = String(capacity ?? '').trim() === '' ? null : Number(capacity);

  if (!cleanClassId) {
    throw makeErr('REQUIRED', 'একটি শ্রেণি নির্বাচন করুন।', 'Select a class.');
  }
  if (!cleanBn && !cleanEn) {
    throw makeErr('REQUIRED', 'শাখার বাংলা অথবা ইংরেজি নাম লিখুন।', 'Enter section name in Bengali or English.');
  }
  if (capNum !== null && (!Number.isFinite(capNum) || capNum < 1)) {
    throw makeErr('INVALID', 'আসন সংখ্যা একটি সঠিক ধনাত্মক সংখ্যা হতে হবে।', 'Capacity must be a positive number.');
  }

  const all = await db.getAll('sections');
  const duplicate = all.find((s) => {
    if (s.id === id || s.classId !== cleanClassId) return false;
    return (cleanBn && norm(s.nameBn || s.name) === norm(cleanBn)) || (cleanEn && norm(s.nameEn || s.name) === norm(cleanEn));
  });
  if (duplicate) {
    throw makeErr('DUPLICATE', 'এই শ্রেণিতে একই নামের শাখা ইতিমধ্যে রয়েছে।', 'A section with this name already exists in the selected class.');
  }

  const now = new Date().toISOString();
  let saved;
  if (id) {
    const existing = all.find((s) => s.id === id);
    if (!existing) {
      throw makeErr('NOT_FOUND', 'শাখাটি খুঁজে পাওয়া যায়নি।', 'Section not found.');
    }
    saved = {
      ...existing,
      classId: cleanClassId,
      name: cleanBn || cleanEn,
      nameBn: cleanBn,
      nameEn: cleanEn,
      room: cleanRoom,
      capacity: capNum,
      updatedAt: now,
    };
    await db.put('sections', saved);
  } else {
    saved = {
      id: generateId('sec'),
      classId: cleanClassId,
      name: cleanBn || cleanEn,
      nameBn: cleanBn,
      nameEn: cleanEn,
      room: cleanRoom,
      capacity: capNum,
      createdAt: now,
      updatedAt: now,
    };
    await db.add('sections', saved);
  }

  await logActivity(
    ACTIVITY_TYPES.ACADEMIC_UPDATED,
    `${id ? 'Updated' : 'Created'} section "${saved.nameEn || saved.nameBn}".`,
    { entity: 'section', id: saved.id, classId: saved.classId },
  );

  return saved;
}

export async function deleteSection(sectionId) {
  const [existing, students] = await Promise.all([
    db.get('sections', sectionId),
    db.getAll('students'),
  ]);
  if (!existing) return;

  if (students.some((s) => s.sectionId === sectionId)) {
    throw makeErr(
      'HAS_LINKS',
      'এই শাখায় শিক্ষার্থী যুক্ত রয়েছে। আগে শিক্ষার্থীদের অন্য শাখায় স্থানান্তর করুন।',
      'This section has linked students. Reassign them first.',
    );
  }

  await db.delete('sections', sectionId);
  await logActivity(
    ACTIVITY_TYPES.ACADEMIC_UPDATED,
    `Deleted section "${existing.nameEn || existing.nameBn}".`,
    { entity: 'section', id: sectionId },
  );
}

/* =========================
   4. GROUPS / STREAMS
   ========================= */

export async function saveGroup({ id = null, nameBn = '', nameEn = '', code = '' }) {
  const cleanBn = String(nameBn ?? '').trim();
  const cleanEn = String(nameEn ?? '').trim();
  const cleanCode = String(code ?? '').trim().toUpperCase();

  if (!cleanBn && !cleanEn) {
    throw makeErr('REQUIRED', 'বিভাগের বাংলা অথবা ইংরেজি নাম লিখুন।', 'Enter group name in Bengali or English.');
  }

  const all = await db.getAll('groups');
  const duplicate = all.find((g) => {
    if (g.id === id) return false;
    return (
      (cleanBn && norm(g.nameBn || g.name) === norm(cleanBn)) ||
      (cleanEn && norm(g.nameEn || g.name) === norm(cleanEn)) ||
      (cleanCode && norm(g.code) === norm(cleanCode))
    );
  });
  if (duplicate) {
    throw makeErr('DUPLICATE', 'একই নাম বা কোডের বিভাগ ইতিমধ্যে রয়েছে।', 'A group with this name or code already exists.');
  }

  const now = new Date().toISOString();
  let saved;
  if (id) {
    const existing = all.find((g) => g.id === id);
    if (!existing) {
      throw makeErr('NOT_FOUND', 'বিভাগটি খুঁজে পাওয়া যায়নি।', 'Group not found.');
    }
    saved = {
      ...existing,
      name: cleanBn || cleanEn,
      nameBn: cleanBn,
      nameEn: cleanEn,
      code: cleanCode,
      updatedAt: now,
    };
    await db.put('groups', saved);
  } else {
    saved = {
      id: generateId('grp'),
      name: cleanBn || cleanEn,
      nameBn: cleanBn,
      nameEn: cleanEn,
      code: cleanCode,
      createdAt: now,
      updatedAt: now,
    };
    await db.add('groups', saved);
  }

  await logActivity(
    ACTIVITY_TYPES.ACADEMIC_UPDATED,
    `${id ? 'Updated' : 'Created'} group "${saved.nameEn || saved.nameBn}".`,
    { entity: 'group', id: saved.id },
  );

  return saved;
}

export async function deleteGroup(groupId) {
  const [existing, subjects] = await Promise.all([
    db.get('groups', groupId),
    db.getAll('subjects'),
  ]);
  if (!existing) return;

  if (subjects.some((s) => s.groupId === groupId)) {
    throw makeErr(
      'HAS_LINKS',
      'এই বিভাগে বিষয় যুক্ত রয়েছে। আগে সেগুলো পরিবর্তন বা মুছুন।',
      'This group has linked subjects. Update or remove them first.',
    );
  }

  await db.delete('groups', groupId);
  await logActivity(
    ACTIVITY_TYPES.ACADEMIC_UPDATED,
    `Deleted group "${existing.nameEn || existing.nameBn}".`,
    { entity: 'group', id: groupId },
  );
}
