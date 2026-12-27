import { renderComingSoonModule } from '../coming-soon.js';

export function renderSubjectsModule(container) {
  renderComingSoonModule(container, {
    titleKey: 'navSubjects',
    iconName: 'bookOpen',
    summaryEn: 'Configure compulsory, optional (4th), and group-specific subjects with written, MCQ, practical, and pass mark distributions.',
    summaryBn: 'আবশ্যিক, ঐচ্ছিক (চতুর্থ) এবং বিভাগভিত্তিক বিষয়সমূহসহ লিখিত, বহুনির্বাচনি, ব্যবহারিক ও পাস নম্বরের কাঠামো নির্ধারণ করুন।',
    plannedItemsEn: ['Subject codes & bilingual titles', 'Class & group assignment', 'Written / MCQ / Practical breakdown', '4th subject GPA rule support'],
    plannedItemsBn: ['বিষয় কোড ও দ্বিভাষিক নাম', 'শ্রেণি ও বিভাগ ভিত্তিক বণ্টন', 'লিখিত / MCQ / ব্যবহারিক বিভাজন', 'চতুর্থ বিষয়ের GPA নিয়ম'],
  });
}
