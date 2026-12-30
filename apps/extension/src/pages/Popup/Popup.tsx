import React from 'react';
import ConfigForm from '../../components/ConfigForm';
import { LocalImgModel } from '../../models/LocalImgModel';
import '@arco-design/web-react/dist/css/arco.css';
import './Popup.css';

const Popup = () => {
  return (
    // @ts-ignore
    <LocalImgModel.Provider>
      <div className="App">
        <ConfigForm type="popup" />
      </div>
    </LocalImgModel.Provider>
  );
};

export default Popup;
