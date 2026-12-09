function sendAudio(req,res,{ mime,content }) {
  res.type(mime).set('Accept-Ranges','bytes');
  const ranges = req.range(content.length);
  if (ranges === -1) return res.status(416).set('Content-Range','bytes */' + content.length).end();
  if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
    const { start,end } = ranges[0];
    return res.status(206).set('Content-Range',`bytes ${start}-${end}/${content.length}`).send(content.subarray(start,end+1));
  }
  return res.send(content);
}
module.exports = { sendAudio };
