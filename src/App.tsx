import { BrowserRouter } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import { ModulesArea } from './components/ModulesArea'
import { GalleryRoutes } from './components/GalleryRoutes'

export default function App() {
  return <BrowserRouter><AuthProvider><ModulesArea><GalleryRoutes /></ModulesArea></AuthProvider></BrowserRouter>
}
