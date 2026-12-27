import { renderComingSoonModule } from '../coming-soon.js';

export function renderAcademicModule(container) {
  renderComingSoonModule(container, {
    titleKey: 'navAcademic',
    iconName: 'layers',
    summaryEn: 'Manage multiple academic years, classes, sections, and academic groups (Science, Humanities, Business, or Madrasa divisions) stored directly inside SmartEduDB.',
    summaryBn: 'একাধিক শিক্ষাবর্ষ, শ্রেণি, শাখা এবং বিভাগ (বিজ্ঞান, মানবিক, ব্যবসায় শিক্ষা বা মাদ্রাসা বিভাগ) SmartEduDB-তে পরিচালনা করুন।',
    plannedItemsEn: ['Academic year switching', 'Classes & custom ordering', 'Sections per class', 'Groups / Streams setup'],
    plannedItemsBn: ['একাধিক শিক্ষাবর্ষ পরিবর্তন', 'শ্রেণি ও ক্রম নির্ধারণ', 'প্রতিটি শ্রেণির শাখা', 'বিভাগ / গ্রুপ সেটআপ'],
  });
}
