import { renderComingSoonModule } from '../coming-soon.js';

export function renderStudentsModule(container) {
  renderComingSoonModule(container, {
    titleKey: 'navStudents',
    iconName: 'users',
    summaryEn: 'Paginated student directory engineered for 5,000+ student records per institution with fast IndexedDB indexing, promotion workflows, and Bengali/English fields.',
    summaryBn: 'প্রতি প্রতিষ্ঠানে ৫,০০০+ শিক্ষার্থীর জন্য অপ্টিমাইজড IndexedDB শিক্ষার্থী তালিকা, রোল ব্যবস্থাপনা ও পরবর্তী শ্রেণিতে উত্তীর্ণ করার সুবিধা।',
    plannedItemsEn: ['Add / Edit student profiles', 'Class, section & roll indexing', 'Paginated search for 5,000+ records', 'Annual class promotion'],
    plannedItemsBn: ['শিক্ষার্থী তথ্য সংযোজন ও সম্পাদনা', 'শ্রেণি, শাখা ও রোল ইনডেক্সিং', '৫,০০০+ শিক্ষার্থীর দ্রুত অনুসন্ধান', 'বার্ষিক প্রমোশন সুবিধা'],
  });
}
