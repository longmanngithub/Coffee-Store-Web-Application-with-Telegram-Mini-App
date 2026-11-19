import handler from '../apps/api/dist/vercel.js';

export const config = {
  api: {
    bodyParser: false
  }
};

export default handler;
