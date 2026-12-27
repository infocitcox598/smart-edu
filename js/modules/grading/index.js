import { renderComingSoonModule } from '../coming-soon.js';

export function renderGradingModule(container) {
  renderComingSoonModule(container, {
    titleKey: 'navResults',
    iconName: 'award',
    summaryEn: 'Configurable GPA and letter-grade calculation engine supporting Bangladesh School and Madrasa board standards.',
    summaryBn: 'বাংলাদেশ স্কুল ও মাদ্রাসা বোর্ডের মানদণ্ড অনুযায়ী কনফিগারযোগ্য GPA ও লেটার গ্রেড ইঞ্জিন।',
    plannedItemsEn: ['GPA 5.00 standard scales', 'Custom institutional grading rules', 'Optional subject bonus point rules', 'Pass / Fail determination'],
    plannedItemsBn: ['GPA ৫.০০ মানদণ্ড', 'কাস্টম গ্রেডিং নিয়ম', 'ঐচ্ছিক বিষয়ের বোনাস পয়েন্ট', 'পাস / ফেল নির্ণয়'],
  });
}
