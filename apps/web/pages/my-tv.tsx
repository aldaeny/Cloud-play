import SectionLayout from '../src/components/layout/SectionLayout';
import PrivatePlayer from '../src/components/iptv/PrivatePlayer';

/**
 * The IPTV player for the operator's Xtream subscription.
 *
 * Linked from the home page, every section hero and the footer so all viewers
 * can open it; the server answers /api/xtream/session publicly while
 * FREE_ACCESS is on.
 */
export default function MyTv() {
  return (
    <SectionLayout title={{ ar: 'البث المباشر والأفلام', en: 'Live TV & Movies' }}>
      {language => <PrivatePlayer language={language} />}
    </SectionLayout>
  );
}
