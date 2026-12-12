import PageHeader from '../components/PageHeader';
import MdAiAssistant from '../components/MdAiAssistant';

export default function MdAiPage() {
  return (
    <div>
      <PageHeader
        title="SBM MD AI Assistant (English / தமிழ்)"
        subtitle="Ask operational, production, financial, inventory, labour, or saltpan questions in English or Tamil to view live database details on screen."
      />
      <MdAiAssistant />
    </div>
  );
}
