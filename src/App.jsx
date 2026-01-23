import React from 'react';
import Sidebar from './components/Sidebar';
import Canvas from './components/Canvas';

function App() {
  return (
    <div className="flex w-full h-screen bg-brand-dark text-white font-sans overflow-hidden">
      <Sidebar />
      <Canvas />
    </div>
  );
}

export default App;
