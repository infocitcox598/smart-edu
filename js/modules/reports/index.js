import { renderComingSoonModule } from '../coming-soon.js';

export function renderReportsModule(container) {
  renderComingSoonModule(container, {
    titleKey: 'navReports',
    iconName: 'barChart',
    summaryEn: 'Generate printable tabulation sheets, subject-wise pass rate summaries, and institution merit lists formatted for A4 paper and PDF export.',
    summaryBn: 'A4 পেপার ও PDF-এর জন্য ট্যাবুলেশন শিট, বিষয়ভিত্তিক পাসের হার এবং মেধা তালিকা রিপোর্ট তৈরি করুন।',
    plannedItemsEn: ['Tabulation sheets (A4 landscape)', 'Merit list reports', 'Subject performance analysis', 'Clean browser PDF print layouts'],
    plannedItemsBn: ['ট্যাবুলেশন শিট (A4 ল্যান্ডস্কেপ)', 'মেধা তালিকা রিপোর্ট', 'বিষয়ভিত্তিক বিশ্লেষণ', 'পরিচ্ছন্ন PDF প্রিন্ট লেআউট'],
  });
}
