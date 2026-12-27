import { renderComingSoonModule } from '../coming-soon.js';

export function renderDocumentsModule(container) {
  renderComingSoonModule(container, {
    titleKey: 'navDocuments',
    iconName: 'fileText',
    summaryEn: 'Print individualized student marksheets, examination admit cards, seat plans, and institutional certificates using your saved logo and principal signature.',
    summaryBn: 'সংরক্ষিত লোগো ও প্রধানের স্বাক্ষর ব্যবহার করে শিক্ষার্থীর মার্কশিট, প্রবেশপত্র, সিট প্ল্যান ও সনদপত্র প্রিন্ট করুন।',
    plannedItemsEn: ['Individual marksheet generator', 'Exam admit cards', 'Seat plan & attendance sheets', 'Certificates & testimonials'],
    plannedItemsBn: ['শিক্ষার্থীর মার্কশিট তৈরি', 'পরীক্ষার প্রবেশপত্র', 'সিট প্ল্যান ও উপস্থিতি শিট', 'প্রত্যয়নপত্র ও সনদপত্র'],
  });
}
