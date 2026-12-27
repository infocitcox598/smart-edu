import { renderComingSoonModule } from '../coming-soon.js';

export function renderExamsModule(container) {
  renderComingSoonModule(container, {
    titleKey: 'navExams',
    iconName: 'clipboardList',
    summaryEn: 'Create term exams, annual assessments, and combined evaluations linked to classes, subjects, and grading scales.',
    summaryBn: 'সাময়িক, বার্ষিক ও সমন্বিত পরীক্ষা তৈরি করুন এবং শ্রেণি, বিষয় ও গ্রেডিং স্কেলের সাথে সংযুক্ত করুন।',
    plannedItemsEn: ['Half-yearly, Final & Model exams', 'Exam subject mark mapping', 'Combined result weights', 'Exam publication locking'],
    plannedItemsBn: ['অর্ধবার্ষিক, বার্ষিক ও মডেল পরীক্ষা', 'পরীক্ষার বিষয় ও পূর্ণমান ম্যাপিং', 'সমন্বিত ফলাফলের ওজন নির্ধারণ', 'ফলাফল লকিং সুবিধা'],
  });
}
