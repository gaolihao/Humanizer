import Gauge from '../components/Gauge';
import '../index.css';
import '../App.css';

export default {
  title: 'Components/Gauge',
  component: Gauge,
  decorators: [
    (Story) => (
      <div className="workspace">
        <div className="panel-top">
          <Story />
        </div>
      </div>
    ),
  ],
  argTypes: {
    value: {
      control: { type: 'range', min: 0, max: 100, step: 1 },
    },
  },
};

export const Empty = {
  args: {
    value: null,
  },
};

export const Low = {
  args: {
    value: 25,
  },
};

export const Medium = {
  args: {
    value: 50,
  },
};

export const High = {
  args: {
    value: 85,
  },
};

export const BeforeAndAfter = {
  args: {
    value: 52,
    before: 79,
  },
};
