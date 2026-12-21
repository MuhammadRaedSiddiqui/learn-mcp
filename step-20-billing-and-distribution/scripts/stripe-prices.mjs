// Run manually in a shell with STRIPE_SECRET_KEY set. Only public IDs are printed.
const key = process.env.STRIPE_SECRET_KEY;
if (!/^sk_test_[a-zA-Z0-9]+$/.test(key ?? '')) throw Error('A test-mode Stripe key is required.');
async function post(path, params, idempotency) {
  const result = await fetch('https://api.stripe.com/v1/'+path, {
    method:'POST', redirect:'error', headers:{Authorization:'Bearer '+key,'Idempotency-Key':'stockroom-step20-'+idempotency},
    body:new URLSearchParams(params)
  });
  if (!result.ok) throw Error();
  const object = await result.json();
  if (object.livemode !== false || !/^(prod|price)_[a-zA-Z0-9]+$/.test(object.id)) throw Error();
  return object.id;
}
try {
  for (const [name,amount] of [['Pro','1900'],['Team','5900']]) {
    const product = await post('products',{name:'Stockroom '+name},name+'-product');
    const price = await post('prices',{product,currency:'usd',unit_amount:amount,'recurring[interval]':'month',
      lookup_key:'stockroom_step20_'+name.toLowerCase()},name+'-monthly-'+amount);
    console.log(name,product,price);
  }
} catch { console.error('Could not create test catalog. Check existing products and prices in the test dashboard before retrying.'); process.exitCode=1; }
