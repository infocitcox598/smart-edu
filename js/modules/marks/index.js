import { renderComingSoonModule } from '../coming-soon.js';

export function renderMarksModule(container) {
  renderComingSoonModule(container, {
    titleKey: 'navMarks',
    iconName: 'edit',
    summaryEn: 'Fast, keyboard- and mobile-friendly marks entry grid with instant range validation, absent toggles, and safe local auto-saving.',
    summaryBn: 'কীবোর্ড ও মোবাইল-বান্ধব দ্রুত নম্বর এন্ট্রি গ্রিড, সীমা যাচাই, অনুপস্থিত চিহ্নিতকরণ এবং স্বয়ংক্রিয় লোকাল সেভিং।',
    plannedItemsEn: ['Subject-wise mark entry sheets', 'Absent & exempt status handling', 'Written / MCQ / Practical totals', 'Strict out-of-range validation'],
    plannedItemsBn: ['বিষয়ভিত্তিক নম্বর এন্ট্রি শিট', 'অনুপস্থিত ও অব্যাহতি চিহ্নিতকরণ', 'লিখিত / MCQ / ব্যবহারিক যোগফল', 'ভুল নম্বর প্রতিরোধ যাচাই'],
  });
}
