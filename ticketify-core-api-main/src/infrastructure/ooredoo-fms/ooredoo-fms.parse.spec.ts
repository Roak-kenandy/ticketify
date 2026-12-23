import { ConfigService } from '@nestjs/config';
import {
  fmsCommentAuthor,
  OoredooFmsClient,
  signFmsComment,
} from './ooredoo-fms.client';
import { undoublePersonName } from './person-name';
import { FMS_TICKET_STATUS, FMS_MEDIANET_QUEUES } from './ooredoo-fms.types';

describe('Ooredoo FMS constants', () => {
  it('keeps Fault Resolved as status 5 (from Change_Ticket_Status capture)', () => {
    expect(FMS_TICKET_STATUS.FAULT_RESOLVED).toBe(5);
  });

  it('lists the three Medianet queues', () => {
    const names = FMS_MEDIANET_QUEUES.map((q) => q.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "MediaNet Male'",
        'Hulhumale Phase 1',
        'S_Feydhoo_MN',
      ]),
    );
    expect(
      FMS_MEDIANET_QUEUES.find((q) => q.name === 'Hulhumale Phase 1')?.id,
    ).toBe(86);
    expect(FMS_MEDIANET_QUEUES.find((q) => q.name === 'S_Feydhoo_MN')?.id).toBe(
      186,
    );
  });
});

describe('FMS comment author', () => {
  it('puts the mPro login on the note and reads it back when FMS stamps the integration account', () => {
    expect(signFmsComment('Ont install.', 'M.Farish@medianet.com.mv')).toBe(
      'm.farish@medianet.com.mv: Ont install.',
    );
    expect(
      signFmsComment(
        'm.farish@medianet.com.mv: Ont install.',
        'm.farish@medianet.com.mv',
      ),
    ).toBe('m.farish@medianet.com.mv: Ont install.');
    expect(
      fmsCommentAuthor(
        'tech2@medianet.com.mv',
        'm.farish@medianet.com.mv: Ont install.',
        'tech2@medianet.com.mv',
      ),
    ).toBe('m.farish@medianet.com.mv');
  });
});

describe('FMS customer and installation addresses', () => {
  const client = new OoredooFmsClient(
    new ConfigService({ OOREDOO_FMS_ENABLED: 'false' }),
  );

  it('keeps the customer card separate from the installation card', () => {
    const html = `
      <h6>Customer Details</h6>
      <div class="row"><div><p>Name</p></div><div><p>IMRAN KHALEEL</p></div></div>
      <div class="row"><div><p>National ID / PP</p></div><div><p>A319081</p></div></div>
      <div class="row"><div><p>Contact</p></div><div><p>9607981255</p></div></div>
      <div class="row"><div><p>Address</p></div><div><p>-</p></div></div>
      <div class="row"><div><p>Address 2</p></div><div><p>MA. GOOD HEART</p></div></div>
      <div class="row"><div><p>Zip</p></div><div><p>-</p></div></div>
      <div class="row"><div><p>Atoll</p></div><div><p>K.</p></div></div>
      <div class="row"><div><p>Street</p></div><div><p>-</p></div></div>
      <h6>Customer Installation Address</h6>
      <div class="row"><div><p>Name</p></div><div><p>IMRAN KHALEEL</p></div></div>
      <div class="row"><div><p>Contact</p></div><div><p>-</p></div></div>
      <div class="row"><div><p>Address</p></div><div><p>MA. GOOD HEART</p></div></div>
      <div class="row"><div><p>Address 2</p></div><div><p>MA. GOOD HEART</p></div></div>
      <div class="row"><div><p>Street</p></div><div><p>Gul aalaa goalhi</p></div></div>
      <div class="row"><div><p>Atoll</p></div><div><p>K.</p></div></div>
      <h4>Installation Address Details</h4>
    `;
    const detail = (
      client as unknown as {
        parseTicketDetail(id: string, html: string): {
          customer_name: string;
          customer_contact: string;
          customer: { national_id: string | null; address_2: string | null; street: string | null };
          installation: { address: string | null; street: string | null; contact: string | null };
          address_line_1: string | null;
        };
      }
    ).parseTicketDetail('177949', html);
    expect(detail.customer_name).toBe('IMRAN KHALEEL');
    expect(detail.customer_contact).toBe('9607981255');
    expect(detail.customer).toMatchObject({
      national_id: 'A319081',
      address_2: 'MA. GOOD HEART',
      street: null,
    });
    expect(detail.installation).toMatchObject({
      address: 'MA. GOOD HEART',
      street: 'Gul aalaa goalhi',
      contact: null,
    });
    expect(detail.address_line_1).toBe('MA. GOOD HEART');
  });

  it('keeps one copy when FMS joins the same name onto itself', () => {
    const html = `
      <h6>Customer Details</h6>
      <div><p>Name</p></div><div><p>Ali Hossain Ali Hossain</p></div>
      <h6>Customer Installation Address</h6>
      <div><p>Name</p></div><div><p>Ali Hossain Ali Hossain</p></div>
    `;
    const detail = (
      client as unknown as {
        parseTicketDetail(id: string, html: string): {
          customer_name: string;
          customer: { name: string | null };
          installation: { name: string | null };
        };
      }
    ).parseTicketDetail('177950', html);
    expect(detail.customer_name).toBe('Ali Hossain');
    expect(detail.customer.name).toBe('Ali Hossain');
    expect(detail.installation.name).toBe('Ali Hossain');
    expect(undoublePersonName('Naufal Saeed')).toBe('Naufal Saeed');
    expect(undoublePersonName('Ali Ali')).toBe('Ali Ali');
    expect(undoublePersonName('IMRAN KHALEEL IMRAN KHALEEL')).toBe(
      'IMRAN KHALEEL',
    );
  });

  it('reads the account id from the account_info link', () => {
    const html = `
      <div class="row">
        <div class="col-md-6 col-6"><p>Account Number</p></div>
        <div class="col-md-6 col-6">
          <a href="https://www.ooredoo.mv/webapps/FMS/public/customers/account_info/40108549">40108549</a>
        </div>
      </div>
      <div class="row">
        <div class="col-md-6 col-6"><p>Customer ID</p></div>
        <div class="col-md-6 col-6"><p>4165469</p></div>
      </div>
    `;
    const detail = (
      client as unknown as {
        parseTicketDetail(id: string, html: string): { account_number: string | null };
      }
    ).parseTicketDetail('178667', html);
    expect(detail.account_number).toBe('40108549');
  });
});

describe('Ooredoo Field Support PPPoE', () => {
  const client = new OoredooFmsClient(
    new ConfigService({ OOREDOO_FMS_ENABLED: 'false' }),
  );

  it('reads Account Number and Initial Password from the field ticket', () => {
    const html = `
      <h6>Account Details</h6>
      <div><p>Account Number</p></div><div><p>40108386</p></div>
      <div><p>Customer ID</p></div><div><p>4165469</p></div>
      <div><p>Initial Password</p></div><div><p>secret-pass</p></div>
    `;
    const creds = (
      client as unknown as {
        fieldPppoeFromHtml(html: string): {
          username: string | null;
          password: string | null;
        };
      }
    ).fieldPppoeFromHtml(html);
    expect(creds).toEqual({ username: '40108386', password: 'secret-pass' });
  });
});

describe('Ooredoo FMS DataTables row parse', () => {
  const client = new OoredooFmsClient(
    new ConfigService({ OOREDOO_FMS_ENABLED: 'false' }),
  );

  it('maps an open-tab row', () => {
    const summary = client.summaryFromDataTableRow(
      [
        '21 Hours',
        '<a href="https://www.ooredoo.mv/webapps/FMS/public/tickets/ticket_info/177080">177080</a>',
        '40030937  ',
        '2026-11-18 11:58:35',
        '<a style="color: #00ff00">Open</a>',
        "MediaNet Male&#039;",
        'Fault',
        'LOS blinking (Red)- Fiber',
        '2026-11-18 18:42:03',
        'tech2@medianet.com.mv',
        '20 Hours',
      ],
      'open',
    );
    expect(summary).toMatchObject({
      id: '177080',
      account_number: '40030937',
      queue: "MediaNet Male'",
      status: 'Open',
      category: 'Fault',
      sub_category: 'LOS blinking (Red)- Fiber',
      assignee_email: 'tech2@medianet.com.mv',
      updated_at: '2026-11-18 18:42:03',
    });
  });

  it('marks closed-tab rows as Fault Resolved', () => {
    const summary = client.summaryFromDataTableRow(
      [
        '<a style="color: #0000ff">Closed</a>',
        '<a href="https://www.ooredoo.mv/webapps/FMS/public/tickets/ticket_info/177000">177000</a>',
        '4009193  ',
        '2026-11-17 12:22:46',
        '<a style="color: #0000ff">Close</a>',
        "MediaNet Male&#039;",
        'Fault',
        'LOS blinking (Red)- Fiber',
        '2026-11-17 21:33:53',
        'tech2@medianet.com.mv',
        '<a style="color: #0000ff">Closed</a>',
      ],
      'closed',
    );
    expect(summary?.status).toBe('Fault Resolved');
    expect(summary?.id).toBe('177000');
  });
});

describe('FMS installation serial form', () => {
  const client = new OoredooFmsClient(
    new ConfigService({ OOREDOO_FMS_ENABLED: 'false' }),
  );

  it('reads the new-connection customer fields and the Fiber type', () => {
    const html = `
      <form method="post" action="https://www.ooredoo.mv/webapps/FMS/public/tickets/contract_info" id="RegisterValidation">
        <input type="hidden" name="_token" value="secret-token">
        <input name="firstname" value="Fathimath Rausha">
        <input name="middlename" value="">
        <input name="lastname" value="Fathimath Rausha">
        <input name="mobile" value="9609408797">
        <input name="phone_home" value="">
        <input name="phone_work" value="">
        <input name="email" value="person@example.com">
        <input name="address1" value="M.Peace Lilly">
        <input name="address2" value="M.Peace Lilly">
        <input name="street" value="Handhuvaree hingun">
        <input name="company" value="-">
        <input name="zip" value="">
        <select name="storage_medium_type">
          <option value="">Select Option</option>
          <option value="3">Dummy</option>
          <option value="1">Fiber</option>
          <option value="2">Docsis</option>
        </select>
        <input name="storage_medium" type="text">
        <input type="hidden" name="contract_type" value="postpaid">
        <input type="hidden" name="ticket_id" value="178457">
      </form>
    `;
    expect(client.parseInstallationSerialForm(html)).toEqual({
      firstname: 'Fathimath Rausha',
      middlename: '',
      lastname: 'Fathimath Rausha',
      mobile: '9609408797',
      phone_home: '',
      phone_work: '',
      email: 'person@example.com',
      address1: 'M.Peace Lilly',
      address2: 'M.Peace Lilly',
      street: 'Handhuvaree hingun',
      company: '-',
      zip: '',
      storage_medium_type: '1',
      contract_type: 'postpaid',
      ticket_id: '178457',
    });
  });

  it('ignores a ticket page that has no installation contract form', () => {
    const html = `<form action="/customers/sim_num_change"><input name="new_sim_serial"></form>`;
    expect(client.parseInstallationSerialForm(html)).toBeNull();
  });
});

describe('FMS serial change form', () => {
  const client = new OoredooFmsClient(
    new ConfigService({ OOREDOO_FMS_ENABLED: 'false' }),
  );

  it('reads the fiber serial-change fields from the account form', () => {
    const html = `
      <form action="https://www.ooredoo.mv/webapps/FMS/public/customers/dn_number_change">
        <input name="old_sim_serial" value="SHOULD-NOT-READ">
      </form>
      <form method="POST" action="https://www.ooredoo.mv/webapps/FMS/public/customers/sim_num_change">
        <input type="hidden" name="_token" value="secret-token">
        <input type="hidden" name="account_id" value="40100645">
        <input type="hidden" name="old_sim_serial" value="48575443B06C12B7">
        <input type="hidden" name="customer_id" value="CONTR0005544993">
        <input type="hidden" name="internal_customer_id" value="2">
        <input type="hidden" name="user" value="saifullah@medianet.com.mv">
        <select name="sim_type"><option value="FIBER">Fiber Modems</option></select>
        <input type="text" name="new_sim_serial" value="">
        <textarea name="comment"></textarea>
      </form>
    `;
    expect(client.parseSimChangeForm(html)).toEqual({
      account_id: '40100645',
      old_sim_serial: '48575443B06C12B7',
      customer_id: 'CONTR0005544993',
      internal_customer_id: '2',
      user: 'saifullah@medianet.com.mv',
      token: 'secret-token',
    });
  });
});
